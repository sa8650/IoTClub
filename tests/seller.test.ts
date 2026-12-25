import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buy, expectCode, fillApplication, listProduct, openShop, png, signUp, storeInfo, superAdmin, World, type Client, type Shop } from "./harness";

let w: World;
let admin: Client;
let shop: Shop;
let rival: Shop;
beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w);
  shop = await openShop(w, admin, "Volt House");
  rival = await openShop(w, admin, "Circuit Bazaar");
});
afterAll(() => w.close());

describe("seller application", () => {
  let applicant: Client;
  let storeId: string;
  it("saves each step, resumes and refuses to submit half-finished", async () => {
    applicant = await signUp(w, "applicant@shop.test");
    await applicant.ok("POST", "/seller/application", {});
    storeId = (await applicant.refresh()).user.store.id;
    expectCode(await applicant.post("/seller/application/submit", { consent: true, accurate: true }), 400, "APPLICATION_INCOMPLETE");
    await fillApplication(w, applicant, "Pi Corner", "5512345678");
    const saved = await applicant.ok("GET", "/seller/application");
    expect(saved.personal.legalName).toBe("Rahim Uddin");
    expect(saved.identity.nidLast4).toBe("5678");
    expect(JSON.stringify(saved)).not.toContain("5512345678");
    expect((await applicant.post("/seller/application/submit", { accurate: true })).status).toBe(422);
  });

  it("keeps an unapproved store from selling, and out of public view", async () => {
    await applicant.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
    expectCode(await applicant.put("/seller/application/identity", { nidNumber: "5512345679" }), 409, "APPLICATION_LOCKED");
    expectCode(await applicant.post("/seller/products", {}), 403, "STORE_NOT_APPROVED");
    expectCode(await applicant.post("/seller/shipping", {}), 403, "STORE_NOT_APPROVED");
    expect((await w.visitor().get("/stores/pi-corner")).status).toBe(404);
  });

  it("walks through review, more information, resubmission and approval with a full history", async () => {
    await admin.ok("POST", `/admin/verification/${storeId}/decision`, { decision: "start_review" });
    expect((await admin.post(`/admin/verification/${storeId}/decision`, { decision: "request_info", note: "" })).status).toBe(400);
    await admin.ok("POST", `/admin/verification/${storeId}/decision`, { decision: "request_info", note: "The back of the NID is not readable." });
    await applicant.ok("PUT", "/seller/application/identity", { nidNumber: "5512345678" });
    await applicant.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
    await admin.ok("POST", `/admin/verification/${storeId}/decision`, { decision: "approve" });
    const { events, status } = await admin.ok("GET", `/admin/verification/${storeId}`);
    expect(status).toBe("approved");
    expect(events.map((e: { event: string }) => e.event)).toEqual(expect.arrayContaining(["Application started", "Application submitted", "Review started", "More information requested", "Store approved"]));
    expect((await w.visitor().get("/stores/pi-corner")).status).toBe(200);
    expectCode(await admin.post(`/admin/verification/${storeId}/decision`, { decision: "reject", note: "Changed my mind later" }), 409, "STALE_STATUS");
    // The same login keeps its buyer features.
    expect((await applicant.get("/account/orders")).status).toBe(200);
  });

  it("flags one NID used by two applications", async () => {
    const twin = await signUp(w, "twin@shop.test");
    await fillApplication(w, twin, "Twin Store", "5512345678");
    await twin.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
    const id = (await twin.refresh()).user.store.id;
    expect((await admin.ok("GET", `/admin/verification/${id}`)).duplicates).toHaveLength(1);
  });
});

describe("identity documents", () => {
  it("are encrypted at rest and never reachable without permission", async () => {
    const doc = await w.one("SELECT id, object_key, store_id FROM verification_documents WHERE store_id = ? AND kind = 'nid_front'", shop.storeId);
    const stored = new Uint8Array(await (await w.env.STORAGE.get(doc.object_key))!.arrayBuffer());
    const original = new Uint8Array(await png().arrayBuffer());
    expect(Buffer.from(stored).includes(Buffer.from(original.subarray(0, 8)))).toBe(false);
    const row = await w.one("SELECT nid_number_enc, legal_name_enc FROM seller_verifications WHERE store_id = ?", shop.storeId);
    expect(JSON.stringify(row)).not.toContain("Rahim");

    const path = `/admin/verification/${shop.storeId}/documents/${doc.id}`;
    expect((await w.visitor().get(path)).status).toBe(401);
    for (const who of [shop.client, rival.client]) expectCode(await who.get(path), 403, "ADMIN_FORBIDDEN");
    expect((await w.visitor().raw("GET", `/media/${doc.object_key}`)).status).toBe(404);

    const res = await admin.raw("GET", `/api${path}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(original);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const log = await w.one("SELECT COUNT(*) n FROM admin_audit_logs WHERE action = 'kyc.document_viewed' AND target_id = ?", shop.storeId);
    expect(log.n).toBe(1);
  });

  it("need the separate identity permission, and every read is logged", async () => {
    const officer = await signUp(w, "moderator@shop.test");
    await admin.ok("PUT", "/admin/security/members", { email: "moderator@shop.test", roleId: "role_catalog_moderator" });
    await officer.refresh();
    expectCode(await officer.post(`/admin/verification/${shop.storeId}/identity`), 403, "ADMIN_FORBIDDEN");
    const identity = await admin.ok("POST", `/admin/verification/${shop.storeId}/identity`);
    expect(identity.nidNumber).toMatch(/^\d{13}$/);
    const log = await w.one("SELECT summary, metadata FROM admin_audit_logs WHERE action = 'kyc.identity_viewed'");
    expect(JSON.stringify(log)).not.toContain(identity.nidNumber);
    const listing = await admin.ok("GET", "/admin/verification?status=approved");
    expect(JSON.stringify(listing)).not.toContain(identity.nidNumber);
  });

  it("reject files that are not what they claim to be", async () => {
    const c = await signUp(w, "files@shop.test");
    await c.ok("POST", "/seller/application", {});
    const form = new FormData();
    form.set("kind", "nid_front");
    form.set("file", new File(["<svg onload=alert(1)>"], "nid.png", { type: "image/png" }));
    expectCode(await c.post("/seller/application/documents", form), 415, "FILE_TYPE");
  });

  it("are deleted when retention ends", async () => {
    const c = await signUp(w, "rejected@shop.test");
    await fillApplication(w, c, "Short Lived");
    await c.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
    const id = (await c.refresh()).user.store.id;
    await admin.ok("POST", `/admin/verification/${id}/decision`, { decision: "reject", note: "The documents do not match the name." });
    const keys = await w.all("SELECT object_key FROM verification_documents WHERE store_id = ?", id);
    expect(keys).toHaveLength(2);
    await w.run("UPDATE seller_verifications SET purge_after = ? WHERE store_id = ?", Date.now() - 1000, id);
    await admin.ok("POST", "/admin/setup/maintenance");
    expect(await w.one("SELECT nid_number_enc, legal_name_enc, (SELECT COUNT(*) FROM verification_documents WHERE store_id = v.store_id) docs FROM seller_verifications v WHERE store_id = ?", id)).toEqual({ nid_number_enc: null, legal_name_enc: null, docs: 0 });
    expect(await w.env.STORAGE.get(keys[0].object_key)).toBeNull();
  });
});

describe("public store page", () => {
  it("shows no private contact or verification data", async () => {
    const page = JSON.stringify(await w.visitor().ok("GET", `/stores/${shop.slug}`));
    for (const secret of ["01812345678", "store@shop.test", "Rahim", "01712345678", "volthouse@shop.test", "nid"]) expect(page).not.toContain(secret);
  });
  it("shows support contact only when the seller turns it on", async () => {
    const base = { description: "Development boards and sensors with local support.", isOpen: true, returnWindowDays: 7, handlingDays: 1, supportPhone: "01612345678" };
    await shop.client.ok("PATCH", "/seller/store", { ...base, showSupportContact: false });
    expect((await w.visitor().ok("GET", `/stores/${shop.slug}`)).supportPhone).toBe("");
    await shop.client.ok("PATCH", "/seller/store", { ...base, showSupportContact: true });
    expect((await w.visitor().ok("GET", `/stores/${shop.slug}`)).supportPhone).toBe("01612345678");
  });
});

describe("listings", () => {
  it("cannot be published without a delivery zone", async () => {
    const c = await signUp(w, "nozone@shop.test");
    await fillApplication(w, c, "No Zone");
    await c.ok("POST", "/seller/application/submit", { consent: true, accurate: true });
    const id = (await c.refresh()).user.store.id;
    await admin.ok("POST", `/admin/verification/${id}/decision`, { decision: "approve" });
    await c.refresh();
    await expect(listProduct(w, { client: c, storeId: id, slug: "" })).rejects.toThrow("SHIPPING_REQUIRED");
  });

  it("keep price, SKU and stock per variant and reject duplicate SKUs", async () => {
    const p = await listProduct(w, shop, { name: "Raspberry Pi 5 single-board computer", modelNumber: "Raspberry Pi 5", variants: [{ name: "4 GB", sku: "PI5-4", price: 850_000, stock: 4 }, { name: "8 GB", sku: "PI5-8", price: 1_150_000, salePrice: 1_100_000, stock: 2 }] });
    const page = await w.visitor().ok("GET", `/products/${p.slug}`);
    expect(page.variants.map((v: Record<string, unknown>) => [v.name, v.price, v.stock])).toEqual([["4 GB", 850_000, 4], ["8 GB", 1_100_000, 2]]);
    await expect(listProduct(w, shop, {}, { sku: "PI5-4" })).rejects.toThrow("SKU");
    await listProduct(w, rival, {}, { sku: "PI5-4" });
  });

  it("wait for review when moderation is on", async () => {
    const { site } = await admin.ok("GET", "/admin/settings");
    await admin.ok("PUT", "/admin/settings/site", { ...site, requireProductReview: true });
    await expect(listProduct(w, shop, { name: "Waiting for review board" })).rejects.toThrow("needs review");
    const row = await w.one("SELECT id, slug FROM products WHERE name = 'Waiting for review board'");
    expect((await w.visitor().get(`/products/${row.slug}`)).status).toBe(404);
    await admin.ok("POST", `/admin/products/${row.id}/moderate`, { action: "approve", note: "" });
    expect((await w.visitor().get(`/products/${row.slug}`)).status).toBe(200);
    await admin.ok("PUT", "/admin/settings/site", { ...site, requireProductReview: false });
  });
});

describe("cross-seller access", () => {
  it("never lets one seller read or change another seller's records", async () => {
    const p = await listProduct(w, shop, { name: "Private stock board" });
    const buyer = await signUp(w, "crossbuyer@shop.test");
    const order = await buy(buyer, { variantId: p.variantId });
    const { order_id } = await w.one("SELECT order_id FROM invoices WHERE id = ?", order.body.invoiceId);
    const zone = await w.one("SELECT id FROM seller_shipping_zones WHERE store_id = ?", shop.storeId);
    const { id: coupon } = await shop.client.ok("POST", "/seller/coupons", { code: "OWNED", kind: "percent", percentOff: 5 });
    const r = rival.client;
    const zoneBody = { name: "Mine", areas: [{ district: "Dhaka" }], rates: [{ service: "standard", fee: 0, minDays: 0, maxDays: 1 }] };
    const attempts = await Promise.all([
      r.get(`/seller/products/${p.id}`), r.post(`/seller/products/${p.id}/status`, { action: "archive" }), r.delete(`/seller/products/${p.id}`), r.post(`/seller/inventory/${p.variantId}`, { onHand: 0 }),
      r.get(`/seller/orders/${order_id}`), r.post(`/seller/orders/${order_id}/status`, { status: "confirmed" }), r.post(`/seller/orders/${order_id}/cancel`, { reasonCode: "out_of_stock" }), r.post(`/seller/orders/${order_id}/payment`, { status: "cod_collected" }),
      r.put(`/seller/shipping/${zone.id}`, zoneBody), r.delete(`/seller/shipping/${zone.id}`), r.put(`/seller/coupons/${coupon}`, { code: "STOLEN", kind: "percent", percentOff: 90 }), r.delete(`/seller/coupons/${coupon}`),
    ]);
    expect(attempts.map((a) => a.status)).toEqual(attempts.map(() => 404));
    expect((await r.get(`/seller/inventory/${p.variantId}/history`)).body).toEqual([]);
    expect((await r.ok("GET", "/seller/orders")).items).toEqual([]);
    expect((await buyer.get("/seller/orders")).status).toBe(403);
  });

  it("does not accept another seller's uploaded images", async () => {
    const image = await rival.client.upload("product");
    await expect(listProduct(w, shop, { images: [{ id: image.id, alt: "" }] })).rejects.toThrow("ASSET_INVALID");
  });
});

describe("suspension", () => {
  it("hides the store and its listings at once", async () => {
    const temp = await openShop(w, admin, "Temp Traders");
    const p = await listProduct(w, temp, { name: "Suspended seller board" });
    await admin.ok("POST", `/admin/stores/${temp.storeId}/status`, { status: "suspended", reason: "Repeated policy violations" });
    const guest = w.visitor();
    expect((await guest.get(`/stores/${temp.slug}`)).status).toBe(404);
    expect((await guest.get(`/products/${p.slug}`)).status).toBe(404);
    expect((await guest.post("/cart/items", { variantId: p.variantId })).status).toBe(404);
    expect((await guest.ok("GET", "/products?q=suspended")).items).toEqual([]);
  });
});

describe("identity checks the admin can switch off", () => {
  const FULL = { requireIdentity: true, requirePersonal: true, requireNidNumber: true, requireNidFront: true, requireNidBack: true, requireSelfie: false, requireTradeLicense: false, requireExtraDocuments: false };
  const OFF = { ...FULL, requireIdentity: false, requirePersonal: false, requireNidNumber: false, requireNidFront: false, requireNidBack: false };
  it("lets a seller submit without identity details when the marketplace does not require them", async () => {
    await admin.ok("PUT", "/admin/settings/verification", OFF);
    try {
      const light = await signUp(w, "light@shop.test");
      await light.ok("POST", "/seller/application", {});
      await light.ok("PUT", "/seller/application/store", storeInfo("Quick Parts"));
      // No consent tick, no personal details, no NID, no documents: the settings say they are not needed.
      await light.ok("POST", "/seller/application/submit", { accurate: true });
      const state = await light.ok("GET", "/seller/application");
      expect(state.requirements.requireIdentity).toBe(false);
      expect(state.store.status).toBe("submitted");
    } finally {
      await admin.ok("PUT", "/admin/settings/verification", FULL);
    }
    const strict = await signUp(w, "strict@shop.test");
    await strict.ok("POST", "/seller/application", {});
    await strict.ok("PUT", "/seller/application/store", storeInfo("Strict Parts"));
    expectCode(await strict.post("/seller/application/submit", { consent: true, accurate: true }), 400, "APPLICATION_INCOMPLETE");
    expect((await strict.ok("GET", "/seller/application")).requirements.requireIdentity).toBe(true);
  });
});

describe("unused image cleanup", () => {
  it("removes replaced product and store images from storage, but never one still in use", async () => {
    const clean = await openShop(w, admin, "Cleanup Parts");
    const first = await clean.client.upload("product");
    const second = await clean.client.upload("product");
    const listed = await listProduct(w, clean, {
      images: [{ id: first.id, alt: "Front" }],
      variants: [{ sku: "CLEAN-1", price: 65_000, stock: 10, imageId: first.id }],
    });
    const keyOf = async (id: string) => (await w.one("SELECT object_key FROM media_assets WHERE id = ?", id))?.object_key as string;
    const firstKey = await keyOf(first.id);
    const secondKey = await keyOf(second.id);
    const editBody = (d: any, images: unknown[], imageId: string | null) => ({
      name: d.name, categoryId: d.categoryId, brand: d.brand ?? "", modelNumber: d.modelNumber ?? "",
      summary: d.summary ?? "", description: d.description ?? "", condition: d.condition, conditionNote: d.conditionNote ?? "",
      warranty: d.warranty ?? "", shippingNote: d.shippingNote ?? "", datasheetUrl: d.datasheetUrl ?? "", documentationUrl: d.documentationUrl ?? "",
      isReturnable: Boolean(d.isReturnable), isFeatured: Boolean(d.isFeatured), shippingMode: d.shippingMode, shippingDistricts: d.shippingDistricts ?? [],
      specs: d.specs ?? {}, publish: true, images,
      variants: [{ id: listed.variantId, name: "", sku: "CLEAN-1", price: 65_000, stock: 10, imageId }],
    });
    // Replace the gallery photo while the variant still uses the first image: it must survive.
    let detail = await clean.client.ok("GET", `/seller/products/${listed.id}`);
    await clean.client.ok("PUT", `/seller/products/${listed.id}`, editBody(detail, [{ id: second.id, alt: "Front" }], first.id));
    expect(await w.env.STORAGE.get(firstKey)).not.toBeNull();
    // Replace the variant photo too: now nothing references the first image.
    detail = await clean.client.ok("GET", `/seller/products/${listed.id}`);
    await clean.client.ok("PUT", `/seller/products/${listed.id}`, editBody(detail, [{ id: second.id, alt: "Front" }], second.id));
    expect(await w.env.STORAGE.get(firstKey)).toBeNull();
    expect(await w.one("SELECT 1 FROM media_assets WHERE id = ?", first.id)).toBeFalsy();
    expect(await w.env.STORAGE.get(secondKey)).not.toBeNull();
    // Deleting the product removes its remaining images.
    await clean.client.ok("DELETE", `/seller/products/${listed.id}`);
    expect(await w.env.STORAGE.get(secondKey)).toBeNull();

    // Store logos follow the same rule.
    const logo1 = await clean.client.upload("store");
    const logo2 = await clean.client.upload("store");
    const storeBody = async (logoAssetId: string) => {
      const s = await clean.client.ok("GET", "/seller/store");
      return {
        description: s.description, announcement: s.announcement, isOpen: true, closedMessage: s.closedMessage,
        returnPolicy: s.returnPolicy, shippingPolicy: s.shippingPolicy, returnWindowDays: s.returnWindowDays, handlingDays: s.handlingDays,
        supportPhone: s.supportPhone, supportEmail: s.supportEmail, showSupportContact: Boolean(s.showSupportContact),
        logoAssetId, bannerAssetId: s.bannerAssetId ?? null,
      };
    };
    const logo1Key = await keyOf(logo1.id);
    await clean.client.ok("PATCH", "/seller/store", await storeBody(logo1.id));
    expect(await w.env.STORAGE.get(logo1Key)).not.toBeNull();
    await clean.client.ok("PATCH", "/seller/store", await storeBody(logo2.id));
    expect(await w.env.STORAGE.get(logo1Key)).toBeNull();
    expect((await clean.client.ok("GET", "/seller/store")).logoAssetId).toBe(logo2.id);
  });
});

describe("admin editing a store profile", () => {
  it("saves for the seller, records the changed fields and refuses everyone else", async () => {
    const target = await openShop(w, admin, "Profile Parts");
    const before = await admin.ok("GET", `/admin/stores/${target.storeId}`);
    const body = {
      name: "Profile Parts and Sensors", district: "Chattogram", area: "", businessAddress: "12 Station Road",
      businessPhone: "01987654321", businessEmail: "hello@profile.test", supportPhone: "", supportEmail: "",
      showSupportContact: false, description: "A radio parts shop with tested modules and honest delivery times.",
      announcement: "", isOpen: true, closedMessage: "", returnPolicy: "", shippingPolicy: "", returnWindowDays: 7, handlingDays: 2,
    };
    const saved = await admin.ok("PUT", `/admin/stores/${target.storeId}/profile`, body);
    expect(saved.changed).toEqual(expect.arrayContaining(["name", "district", "business_address", "business_phone"]));
    const after = await admin.ok("GET", `/admin/stores/${target.storeId}`);
    expect(after.name).toBe("Profile Parts and Sensors");
    expect(after.district).toBe("Chattogram");
    expect(after.businessPhone).toBe("01987654321");
    expect(after.ownerId).toBe(before.ownerId);
    expect(after.slug).toBe(before.slug);
    const audit = await w.one("SELECT actor_id, summary, metadata FROM admin_audit_logs WHERE action = 'store.profile_updated' AND target_id = ?", target.storeId);
    expect(audit.actor_id).toBe((await admin.refresh()).user.id);
    expect(JSON.parse(audit.metadata).fields).toEqual(expect.arrayContaining(["name", "business_phone"]));
    expectCode(await target.client.put(`/admin/stores/${target.storeId}/profile`, body), 403, "ADMIN_FORBIDDEN");
    const buyer = await signUp(w, "profile-buyer@shop.test");
    expectCode(await buyer.put(`/admin/stores/${target.storeId}/profile`, body), 403, "ADMIN_FORBIDDEN");
    expectCode(await admin.put(`/admin/stores/${target.storeId}/profile`, { ...body, district: "Atlantis" }), 422, "VALIDATION");
    expectCode(await admin.put(`/admin/stores/${target.storeId}/profile`, { ...body, district: "Dhaka", area: "Nowhere" }), 400, "BAD_REQUEST");
  });
});

describe("sensor subcategories", () => {
  it("lists the expanded sensor types under Sensors and files products there", async () => {
    const sensorShop = await openShop(w, admin, "Sensor Parts");
    const cats = await sensorShop.client.ok("GET", "/categories");
    const sensors = cats.find((c: any) => c.slug === "sensors");
    expect(sensors.children.map((c: any) => c.slug)).toEqual(expect.arrayContaining([
      "temperature-sensors", "humidity-sensors", "motion-sensors", "distance-sensors", "pressure-sensors",
      "environmental-sensors", "current-and-voltage-sensors", "ir-and-proximity-sensors", "light-and-uv-sensors",
      "gas-smoke-and-air-quality-sensors", "soil-moisture-sensors", "water-level-and-rain-sensors",
      "sound-and-microphone-sensors", "flame-and-fire-sensors", "vibration-and-tilt-sensors",
      "magnetic-hall-effect-and-reed-sensors", "load-cell-and-weight-sensors", "gps-and-position-sensors",
      "ph-tds-and-water-quality-sensors", "flow-and-level-sensors",
    ]));
    const listed = await listProduct(w, sensorShop, { categoryId: "cat_gps_and_position_sensors", name: "GPS NEO-M8N module with antenna" });
    const visitor = w.visitor();
    expect((await visitor.ok("GET", "/products?category=sensors")).items.some((p: any) => p.id === listed.id)).toBe(true);
    expect((await visitor.ok("GET", "/products?category=gps-and-position-sensors")).items.some((p: any) => p.id === listed.id)).toBe(true);
  });
});
