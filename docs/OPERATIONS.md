# Run the marketplace

## Every day

Admin, Overview lists what is waiting. The parts that need a person:

| Work | Where | What to do |
| --- | --- | --- |
| Seller applications | Seller applications | Compare the NID with the details, then approve, ask for information or reject. Every time identity data is opened, it is written to the audit log. |
| Disputes | Support, topic "Return or refund dispute" | Read both sides, choose an outcome and resolve. "Seller at fault" accepts the return. Any other outcome refuses it. |
| Reports | Reports | Private chats can only be read when one of the two people reported them. |
| Failed emails | Announcements, email log | The log says why. Usually a Brevo limit or an unverified sender. |

## Money

The marketplace never holds money. Customers pay the seller, and the seller marks each payment as received after checking the transaction ID in their own wallet app. The site cannot confirm a bKash, Nagad or Rocket payment by itself, and refunds are only recorded, not sent.

There is no commission or seller fee in this version.

### Advance on cash on delivery

A seller can ask for money before dispatch on a cash-on-delivery order: the delivery charge, or a fixed amount of at least ৳1 of their choosing. Set it in **Seller, Payment methods**, under cash on delivery. The buyer pays the advance with one of that store's wallet methods at checkout, and the transaction ID is recorded like any other payment. The site never takes more than half of the order total, whatever the seller types.

The order cannot be accepted or dispatched until the seller marks the advance as received - the same hand-check as any other wallet payment. A failed advance lets the buyer send a corrected transaction ID from the order page.

## Orders

An order holds items from one store.

`Placed → Confirmed → Processing → Packed → Ready for dispatch → Shipped → In transit → Out for delivery → Delivered`

Sellers can skip some steps. A failed delivery can be tried again or recorded as returned. Staff can cancel an order until it is shipped. Cancelling puts the stock back and frees the coupon.

## Ranking

Scores run from 0 to 100. Admin, Ranking shows how each one was built and lets you change the weights.

- New stores start at a neutral 70. Finished orders build trust slowly; faults caused by the seller count at once.
- Each buyer counts once in a store's rating, and at most three orders per buyer count as experience.
- Cancellations caused by the customer never count against the seller.
- Resetting a store's score sets a new starting date. Orders and reviews are not deleted.

## Website copy and notices

Three pages under **Admin, Website** change the public site without a deployment:

- **Pages** edits the title and body of Help, Shipping, Returns, Contact, Company, About, Sell with us, Terms and Privacy. Write a draft, preview it, then publish. Until the first publish, visitors see the built-in copy. `{{siteName}}`, `{{returnDays}}` and the retention periods fill themselves in from Settings. The URLs and footer links never change.
- **Site notices** runs the scrolling bar above the header and the popup dialog: promotion or warning, title, message, image, destination link, and whether a visitor sees the popup once per session or once per period. Both switch off from the same page.
- **Homepage** still edits the banner sliders on the shop front. A banner's photo is shown on its own unless the seller (or admin) leaves the title, text or button switch on; switched-on text sits on a small translucent panel, so the photo is never dimmed under a full-width gradient.

## Identity data

Names, NID numbers, addresses and documents are encrypted before they are stored. They are deleted 90 days after a rejection and 365 days after a store closes. Change both in Admin, Settings, Periods.

Whether a new seller must send identity details at all - name and date of birth, NID number, front and back photos, selfie, trade licence, supporting documents - is chosen in **Admin, Settings, New store identity checks**. Each document can be made mandatory on its own. Switching a check off never deletes what a seller already sent, and the documents stay in the private, encrypted store either way.

Admins with the seller-management permission can correct a store's public profile from **Admin, Stores**: the panel is labelled as an administrator edit, the store keeps its owner and web address, and every change is written to the audit log with the fields named. The seller is notified.

Replaced or deleted images (product photos, logos, covers, banners, brand logos) are removed from the bucket once nothing references them any more — the photo on a past order is never removed — and the scheduled maintenance sweep clears uploads that were never attached to anything, once they are a week old.

The key comes from `SESSION_SECRET`. Never change that secret: identity data would stay closed until the old value is back.

## Email

Admin, Settings, Email configuration holds the sender address and name. It shows whether Brevo accepts the key and the address, and sends a test email with the saved settings. A change works within seconds, without a new deployment. The Brevo API key is a Cloudflare secret. To replace it, change `BREVO_API_KEY` in the Pages project under Settings, Variables and Secrets, and deploy again.

Every message is sent from that platform address, never from a buyer's or seller's address. Order and conversation mail sets Reply-To to the other party — the seller when the buyer is written to, the buyer when the seller is written to — so pressing Reply in a mail client reaches them. Account codes and other system mail carry no Reply-To.

## Clean-up

There is no cron job. While people use the site, one request every 30 minutes also deletes expired data and refreshes scores that are due. On a very quiet site, use Run now in Admin, Setup status.

## If something is wrong

| Problem | Likely cause |
| --- | --- |
| A message that something is "unavailable until" a name is configured | A secret is missing. Setup status says which one. |
| No verification emails | The Brevo key or sender. Look at Email configuration in Settings, and send a test from there. |
| A product is not in search | It is a draft, waiting for review, or its store is closed. Otherwise use Rebuild search index in Search words. |
| "This page stopped working" after a release | An old tab. Reloading fixes it. |
