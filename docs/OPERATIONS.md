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

## Identity data

Names, NID numbers, addresses and documents are encrypted before they are stored. They are deleted 90 days after a rejection and 365 days after a store closes. Change both in Admin, Settings, Periods.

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
