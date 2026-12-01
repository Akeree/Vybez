# Launch checklist (1 Dec 2026)

Where Vybez Social stands before the custom domain, and the exact steps after buying it. Earlier detail: [LAUNCH-AUDIT-2026-11-23](LAUNCH-AUDIT-2026-11-23.md), [OPERATIONS](OPERATIONS.md).

## Ready now

| Area | Status | Notes |
|---|---|---|
| Build | ✅ | `npm run build` makes 46 pages, no dependencies |
| API tests | ✅ | `npm test`: API and launch-plumbing checks pass |
| Phone tests | ✅ | `DJ_OPEN=1 npm run test:mobile` passes at 360 and 390 px |
| Layout | ✅ | No sideways scroll on any page at 390 and 1440 px; no browser errors |
| SEO basics | ✅ | Title, description, canonical, Open Graph and Twitter card on every public page; `robots.txt`, `sitemap.xml`; signed-in pages are `noindex` |
| Link previews | ✅ | Invite links show the night, its photo and date in WhatsApp and iMessage, never the address |
| 404 | ✅ | Branded page with ways back home |
| Security headers | ✅ | CSP, HSTS, frame, referrer and permissions policies in `vercel.json` |
| Legal | ✅ | Privacy and Terms cover nights, group, check-ins and circles |
| Help | ✅ | FAQ with working search (guests, plus-ones, address, door, group, check-ins, circles, cost, data) |

## Needs the domain

These all use the address, so they wait until it's bought.

1. **Buy the domain in Vercel.** Vercel → Domains → Buy, on the `papiwys` team. Buying it there connects it with no DNS work. First choice `joinvybez.com`, backups `govybez.com`, `vybeznights.com`.
2. **Attach it.** Project `vybez` → Settings → Domains → Add the domain. Accept the `www` redirect.
3. **Optional: send the old address to the new one.** In the same Domains list, edit `vybez-ecru.vercel.app` and set it to redirect to the new domain. Old shared invite links keep working because the path is kept.
4. **Set environment variables** (Settings → Environment Variables → Production), then **Redeploy**:
   - `SITE_URL` = `https://<domain>`. Fixes canonical links, the sitemap, link previews and reset links.
   - `CONTACT_EMAIL` = `hello@<domain>`. Replaces the personal Gmail on Privacy, Terms, Help and `security.txt`.
   - `LEGAL_NAME` = your name or registered business.
5. **Email for password reset.** Create a free Resend account, add the domain, and add the DNS records Resend shows in Vercel → Domains → the domain → DNS. When Resend says "Verified", set `RESEND_API_KEY` and `EMAIL_FROM` = `Vybez <hello@<domain>>`, then redeploy.
6. **Inbox for `hello@`.** Either Resend inbound, or a forwarder such as ImprovMX (free) pointing `hello@<domain>` to your own inbox.
7. **Check it.** Open `https://<domain>/api/health`: expect `"ok":true` and `"email":true`. Share one invite link to yourself on WhatsApp and check the preview.
8. **Uptime alert.** UptimeRobot (free) on `https://<domain>/api/health` every 5 minutes.
9. **Search.** Add the domain in Google Search Console (DNS record in Vercel) and submit `https://<domain>/sitemap.xml`.

## From the open PR list (merged with this launch PR)

- Launch plumbing (#11): after merging, Vercel → Storage → Blob → create and connect it (adds `BLOB_READ_WRITE_TOKEN`), then run `node scripts/move-photos-to-blob.mjs` once. Optional: `SENTRY_DSN` from a free Sentry project.
- Circles (#13): three product choices still to confirm: accounts are required to join a circle, any member can create a plan, and the word "occasions".

## Still placeholders

- Pricing figures (₦2,000 per night for hosts) are labelled planned and are not charged in early access.
- DJ software logos are recreations; Vybez DJ stays "coming soon".
