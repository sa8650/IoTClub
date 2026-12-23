import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listProduct, openShop, superAdmin, World, type Client, type Listed, type Shop } from "./harness";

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
