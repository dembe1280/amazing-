MASTERCOMMERCE MANAGER
======================
A separate web app for the owner. It manages the live Mastercommerce app:
  - Usage: questions, learners, speed, errors, subjects, topics
  - AI settings: change provider / API key / model / language / mode
  - Question papers: upload, open, delete

HOW IT CONNECTS
It uses the SAME Supabase project and server functions as Mastercommerce
(mc_api_check, mc_api_get, mc_api_set, mc_api_clear, mc_usage_report,
paper_add, paper_chunk, paper_finish, paper_delete). So when you save an
API key here, Mastercommerce uses it straight away. No changes to the
Mastercommerce files are needed.

DEPLOY (free)
1. Upload this whole folder to a static host as its OWN site, e.g.
   Cloudflare Pages, Netlify or GitHub Pages.
2. Use a separate address from Mastercommerce, e.g. manage.mastercommerce.site
   or a private name nobody would guess.
3. Open it and unlock with your owner passphrase (the same one you use
   for /admin and /admin2 today).

SECURITY NOTES
- The passphrase is kept in memory only, is checked by the server on every
  change, and the app locks itself after 10 minutes idle.
- The saved API key can never be viewed here, only replaced or removed.
- The page is marked noindex (robots.txt, meta tag and _headers file) so
  search engines do not list it.
- _headers is used by Cloudflare Pages and Netlify. On GitHub Pages it is
  ignored (the meta tags still apply).
