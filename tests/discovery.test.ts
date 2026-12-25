import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCode, listProduct, openShop, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

let w: World;
let admin: Client;
let volt: Shop;
let circuit: Shop;
let visitor: Client;
const made: Record<string, Listed> = {};
const names = async (path: string): Promise<string[]> => (await visitor.ok("GET", path)).items.map((i: { name: string }) => i.name);
const search = (q: string, extra = "") => visitor.ok("GET", `/products?q=${encodeURIComponent(q)}${extra}`);

beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w);
  volt = await openShop(w, admin, "Volt House");
  circuit = await openShop(w, admin, "Circuit Bazaar");
  const add = async (key: string, shop: Shop, name: string, modelNumber: string, brand: string, categoryId: string, price: number, extra: Record<string, unknown> = {}, variant: Record<string, unknown> = {}) => {
    w.advance(30);
    made[key] = await listProduct(w, shop, { name, modelNumber, brand, categoryId, summary: name, description: `${name} for connected projects and prototypes.`, ...extra }, { price, ...variant });
  };
  await add("s3", volt, "ESP32-S3 DevKitC-1 N16R8", "ESP32-S3", "Espressif", "cat_esp32", 135_000, { specs: { connectivity: "Wi-Fi + Bluetooth", usb: "USB-C" } });
  await add("wroom", volt, "ESP32 WROOM-32 30-pin board", "ESP32-WROOM-32", "Espressif", "cat_esp32", 55_000, { specs: { connectivity: "Wi-Fi + Bluetooth", usb: "Micro-USB" } });
  await add("wroom2", circuit, "ESP32 WROOM 32 board, CP2102", "ESP32 WROOM 32", "espressif", "cat_esp32", 48_000, { condition: "used", conditionNote: "Tested, light marks on the pins." });
  await add("sonar", circuit, "HC-SR04 distance sensor", "HC-SR04", "Generic", "cat_distance_sensors", 12_000, {}, { salePrice: 9_000 });
  await add("dht", circuit, "DHT22 temperature and humidity sensor", "DHT22", "Aosong", "cat_temperature_sensors", 38_000, {}, { stock: 0 });
  await add("pi", volt, "Raspberry Pi 5 8GB", "SC1112", "Raspberry Pi", "cat_raspberry_pi", 1_250_000);
  visitor = w.visitor();
});
afterAll(() => w.close());

describe("search", () => {
  it.each([["ESP32-S3", "s3"], ["esp32 s3", "s3"], ["esp32s3", "s3"], ["hcsr04", "sonar"], ["HC SR04", "sonar"], ["dht 22", "dht"], ["raspberry pi 5", "pi"]])("puts the right part first for %s", async (q, key) => {
    expect((await search(q)).items[0].id).toBe(made[key]!.id);
  });
  it("finds a part by SKU", async () => {
    const { sku } = await w.one("SELECT sku FROM product_variants WHERE product_id = ?", made.dht!.id);
    expect((await search(sku)).items[0].id).toBe(made.dht!.id);
  });
  it("uses synonyms", async () => {
    expect((await search("ultrasonic")).items.map((i: any) => i.id)).toContain(made.sonar!.id);
    expect((await search("rpi")).items[0].id).toBe(made.pi!.id);
  });
  it("corrects typing mistakes and says so", async () => {
    const r = await search("rasbperry");
    expect(r.correctedQuery?.toLowerCase()).toBe("raspberry");
    expect(r.items[0].id).toBe(made.pi!.id);
  });
  it("survives symbols, long text and empty results", async () => {
    for (const q of ['"', "*", "a OR b", "NEAR(", "esp32') --", "x".repeat(400), "%", "৳৳", "-"]) expect((await visitor.get(`/products?q=${encodeURIComponent(q)}`)).status, q).toBe(200);
    expect(await search("zzzzqqqq")).toMatchObject({ total: 0, items: [] });
  });
  it("groups different spellings of the same model", async () => {
    const view = await visitor.ok("GET", `/products/${made.wroom!.slug}`);
    expect(JSON.stringify(view)).toContain(made.wroom2!.slug);
    expect((await w.one("SELECT COUNT(DISTINCT id) n FROM brands WHERE name = 'espressif' COLLATE NOCASE")).n).toBe(1);
  });
  it("suggests products, categories, brands and stores", async () => {
    const s = await visitor.ok("GET", "/search/suggest?q=esp");
    expect(s.products.length).toBe(3);
    expect(s.categories.map((c: any) => c.name)).toContain("ESP32");
    expect((await visitor.ok("GET", "/search/suggest?q=volt")).stores[0].slug).toBe(volt.slug);
  });
});

describe("filters and sorting", () => {
  it("combines", async () => {
    expect((await names("/products?category=microcontrollers")).length).toBe(3);
    expect(await names("/products?category=esp32&condition=used")).toEqual(["ESP32 WROOM 32 board, CP2102"]);
    expect(await names("/products?q=esp32&minPrice=500&maxPrice=600")).toEqual(["ESP32 WROOM-32 30-pin board"]);
    expect(await names("/products?q=esp32&spec.usb=usb-c")).toEqual(["ESP32-S3 DevKitC-1 N16R8"]);
    expect(await names("/products?discounted=1")).toEqual(["HC-SR04 distance sensor"]);
    expect(await names("/products?inStock=1")).not.toContain("DHT22 temperature and humidity sensor");
    expect((await visitor.ok("GET", `/products?store=${circuit.slug}`)).total).toBe(3);
  });
  it("sorts by price in both directions", async () => {
    const prices = (path: string) => visitor.ok("GET", path).then((r) => r.items.map((i: any) => i.price));
    const up = await prices("/products?sort=price_asc");
    expect(up).toEqual([...up].sort((a, b) => a - b));
    expect(await prices("/products?sort=price_desc")).toEqual([...up].reverse());
  });
  it("shows each item once across pages", async () => {
    const ids = (await Promise.all([1, 2, 3].map((page) => visitor.ok("GET", `/products?pageSize=2&page=${page}`)))).flatMap((r) => r.items.map((i: any) => i.id));
    expect(new Set(ids).size).toBe(6);
  });
  it("hides drafts and listings of suspended stores everywhere", async () => {
    await admin.ok("POST", `/admin/stores/${circuit.storeId}/status`, { status: "suspended", reason: "Testing suspension" });
    expect((await visitor.ok("GET", "/products")).total).toBe(3);
    expect((await search("hc-sr04")).items.map((i: any) => i.id)).not.toContain(made.sonar!.id);
    expect((await visitor.get(`/products/${made.sonar!.slug}`)).status).toBe(404);
    expect((await visitor.raw("GET", `/product/${made.sonar!.slug}`)).status).toBe(404);
    expect(await (await visitor.raw("GET", "/sitemaps/products-1.xml")).text()).not.toContain(made.sonar!.slug);
    await admin.ok("POST", `/admin/stores/${circuit.storeId}/status`, { status: "approved", reason: "Finished testing" });
    expect((await visitor.ok("GET", "/products")).total).toBe(6);
  });
});

describe("pages for crawlers", () => {
  const page = async (path: string) => { const r = await visitor.raw("GET", path); return { status: r.status, headers: r.headers, html: await r.text() }; };
  it("describe a product without running scripts", async () => {
    const { status, html, headers } = await page(`/product/${made.s3!.slug}`);
    expect(status).toBe(200);
    expect(html).toContain("<title>ESP32-S3 DevKitC-1 N16R8 | ");
    expect(html).toContain(`<link rel="canonical" href="https://shop.test/product/${made.s3!.slug}">`);
    const data = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
    expect(data[0]).toMatchObject({ "@type": "Product", offers: { price: 1350, priceCurrency: "BDT", availability: "https://schema.org/InStock" } });
    expect(data[0]).not.toHaveProperty("aggregateRating");
    expect(headers.get("content-security-policy")).toContain("default-src 'self'");
  });
  it("escape seller text", async () => {
    const evil = await listProduct(w, volt, { name: `</title><script>alert(1)</script> board`, summary: `"><img src=x onerror=alert(1)>` });
    const { html } = await page(`/product/${evil.slug}`);
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
  });
  it("cover stores, categories and brands, and return 404 for unknown pages", async () => {
    for (const path of ["/", "/products", `/store/${volt.slug}`, "/category/esp32", "/brand/espressif", "/help"]) expect((await page(path)).status, path).toBe(200);
    for (const path of ["/product/nothing", "/store/nothing", "/category/nothing", "/brand/nothing", "/made-up"]) expect((await page(path)).status, path).toBe(404);
  });
  it("keep private and filtered pages out of the index", async () => {
    for (const path of ["/account/orders", "/seller", "/admin", "/cart", "/orders/INV-1", "/search?q=esp32"]) expect((await page(path)).html, path).toContain('name="robots" content="noindex"');
  });
  it("list public pages in robots.txt and the sitemap", async () => {
    expect((await page("/robots.txt")).html).toContain("Sitemap: https://shop.test/sitemap.xml");
    const index = (await page("/sitemap.xml")).html;
    const parts = [...index.matchAll(/<loc>https:\/\/shop\.test(.*?)<\/loc>/g)].map((m) => m[1]!);
    const all = (await Promise.all(parts.map((p) => page(p)))).map((p) => p.html).join("");
    for (const path of [`/product/${made.s3!.slug}`, `/store/${volt.slug}`, "/category/esp32"]) expect(all).toContain(`https://shop.test${path}<`);
  });
});

it("builds the home page from real listings", async () => {
  const home = await visitor.ok("GET", "/home");
  const items = home.sections.flatMap((s: any) => s.products ?? []);
  expect(items.length).toBeGreaterThan(0);
  expect(home.sections.every((s: any) => (s.products ?? s.stores ?? s.categories).length > 0)).toBe(true);
});

describe("product recommendations", () => {
  it("shows related parts and more from the store, never the current product or sold-out stock", async () => {
    const oos = await listProduct(w, volt, { name: "ESP32 DevKit spare part", modelNumber: "ESP32-SPARE", categoryId: "cat_esp32" }, { price: 40_000, stock: 0 });
    const view = await visitor.ok("GET", `/products/${made.s3!.slug}`);
    const related: string[] = (view.related ?? []).map((p: any) => p.id);
    const more: string[] = (view.moreFromStore ?? []).map((p: any) => p.id);
    expect(related).toContain(made.wroom!.id);
    expect(related).not.toContain(made.s3!.id);
    expect(related).not.toContain(oos.id);
    expect(more).toContain(made.pi!.id);
    expect(more).not.toContain(made.s3!.id);
    expect(more).not.toContain(oos.id);
  });
});

describe("categories", () => {
  it("adds the missing requested groups under the existing tree without duplicates", async () => {
    const roots = await visitor.ok("GET", "/categories");
    const flat: any[] = roots.flatMap((c: any) => [c, ...(c.children ?? [])]);
    expect(flat.length).toBe(106);
    expect(new Set(flat.map((c) => c.id)).size).toBe(106);
    const byName = new Map<string, any>(flat.map((c) => [c.name, c]));
    for (const name of ["3D Printing", "Industrial Automation", "Artificial Intelligence (AI)", "CNC and Laser", "Arduino Shield", "Learning Kit", "Home Automation", "Robotics Parts", "Quadcopter", "Robots", "Solenoid / Lock / Actuator", "PLC", "HMI", "PLC Cable", "Electronics Module", "Audio / Voice / Speech Module", "Keypad / Touch / Human Interface", "Thermal Printer", "3D Printer", "3D Printed", "CNC Router Machine", "Industrial Component"]) {
      expect(byName.has(name), name).toBe(true);
    }
    // Existing rows, slugs and children are untouched.
    expect(flat.some((c) => c.id === "cat_sensors")).toBe(true);
    expect(flat.some((c) => c.id === "cat_arduino")).toBe(true);
    expect(roots.find((c: any) => c.id === "cat_sensors").children.some((c: any) => c.slug === "distance-sensors")).toBe(true);
    expect(roots.find((c: any) => c.id === "cat_3d_printing").children.map((c: any) => c.id)).toEqual(["cat_3d_printers", "cat_3d_printed"]);
    expect(roots.find((c: any) => c.id === "cat_microcontrollers").children.map((c: any) => c.id)).toContain("cat_arduino_shield");
    // Back in Stock is a filter, never a category row.
    expect(flat.some((c) => /back in stock/i.test(c.name))).toBe(false);
    expect((await visitor.ok("GET", "/products?inStock=1")).items.length).toBeGreaterThan(0);
  });
});

describe("seller promotions", () => {
  it("shows only valid banners of approved stores on the hero", async () => {
    const image = await volt.client.upload("banner");
    const created = await volt.client.ok("POST", "/seller/promotions", {
      title: "DevKit week", subtitle: "Boards at half price", ctaLabel: "Shop now",
      destinationType: "product", destinationId: made.s3!.id, imageAssetId: image.id, isActive: true, startsAt: null, endsAt: null,
    });
    const home = await visitor.ok("GET", "/home");
    expect(home.banners.find((b: any) => b.id === created.id)).toMatchObject({ link: `/product/${made.s3!.slug}` });
    expect(home.sections.some((s: any) => s.key === "categories")).toBe(false);
    const mine = await volt.client.ok("GET", "/seller/promotions");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ live: true, image: expect.stringMatching(/^\/media\/banner\//) });

    // Ownership: other sellers and visitors cannot touch it, and only the owner's files and products qualify.
    expectCode(await circuit.client.put(`/seller/promotions/${created.id}`, { title: "Taken over", destinationType: "store", destinationId: circuit.storeId, isActive: true }), 404, "NOT_FOUND");
    expectCode(await circuit.client.delete(`/seller/promotions/${created.id}`), 404, "NOT_FOUND");
    expectCode(await visitor.post("/seller/promotions", { title: "Someone else's banner", destinationType: "store" }), 401, "UNAUTHORIZED");
    expectCode(await volt.client.post("/seller/promotions", { title: "Wrong product", destinationType: "product", destinationId: made.sonar!.id }), 400, "BAD_REQUEST");
    const rivalImage = await circuit.client.upload("banner");
    expectCode(await volt.client.post("/seller/promotions", { title: "Borrowed photo", destinationType: "store", imageAssetId: rivalImage.id }), 400, "ASSET_INVALID");

    // A store destination resolves to the seller's own storefront.
    const storeBanner = await volt.client.ok("POST", "/seller/promotions", { title: "Visit our shop", destinationType: "store", isActive: true, startsAt: null, endsAt: null });
    const home2 = await visitor.ok("GET", "/home");
    expect(home2.banners.find((b: any) => b.id === storeBanner.id)).toMatchObject({ link: `/store/${volt.slug}` });

    // A photo-only banner needs no title, text or button, and switched-off elements stay off.
    const photoOnly = await volt.client.ok("POST", "/seller/promotions", {
      title: "", subtitle: "", ctaLabel: "", showTitle: false, showSubtitle: false, showCta: false,
      destinationType: "store", isActive: true, startsAt: null, endsAt: null,
    });
    expect((await visitor.ok("GET", "/home")).banners.find((b: any) => b.id === photoOnly.id)).toMatchObject({ title: "", subtitle: "", ctaLabel: "", link: `/store/${volt.slug}` });
    const hiddenTitle = await volt.client.ok("POST", "/seller/promotions", {
      title: "Quiet title", subtitle: "Shown text", showTitle: false, showSubtitle: true, showCta: false,
      destinationType: "store", isActive: true, startsAt: null, endsAt: null,
    });
    expect((await visitor.ok("GET", "/home")).banners.find((b: any) => b.id === hiddenTitle.id)).toMatchObject({ title: "", subtitle: "Shown text", ctaLabel: "" });
    expectCode(await volt.client.post("/seller/promotions", { title: "", showTitle: true, destinationType: "store" }), 422, "VALIDATION");
    expectCode(await volt.client.post("/seller/promotions", { title: "Fine title", showSubtitle: true, subtitle: "", destinationType: "store" }), 422, "VALIDATION");

    // Inactive promotions leave the homepage but stay visible in the console.
    await volt.client.ok("PUT", `/seller/promotions/${created.id}`, { title: "DevKit week", subtitle: "Boards at half price", ctaLabel: "Shop now", destinationType: "product", destinationId: made.s3!.id, imageAssetId: image.id, isActive: false, startsAt: null, endsAt: null });
    const home3 = await visitor.ok("GET", "/home");
    expect(home3.banners.some((b: any) => b.id === created.id)).toBe(false);
    expect((await volt.client.ok("GET", "/seller/promotions")).find((b: any) => b.id === created.id)).toMatchObject({ live: false });

    const bannerKey = (await w.one("SELECT object_key FROM media_assets WHERE id = ?", image.id)).object_key as string;
    await volt.client.ok("DELETE", `/seller/promotions/${created.id}`);
    expect(await volt.client.ok("GET", "/seller/promotions")).toHaveLength(3);
    // Deleting the banner removes its photo from the bucket too.
    expect(await w.env.STORAGE.get(bannerKey)).toBeNull();
    expect(await w.one("SELECT 1 FROM media_assets WHERE id = ?", image.id)).toBeFalsy();
  });
});
