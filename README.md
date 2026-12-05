# Empire Kenya ERP

The whole company in one place for Empire Kenya E.P.Z. Ltd: OKLO auction lots in, FIFO stock, blends approved by the taster, orders priced against a minimum margin, pro forma invoices, production planned back from the cargo cut-off, packaging and purchase orders, shipping documents and the Tea Board levy, invoices and receivables, staff, the daily muster and payroll, leads, the monthly compliance checklist, an ElevenLabs voice agent that takes orders from customers, and a directors' view that benchmarks the Kenya P&L against Empire Teas.

## Try it

```bash
npm install
npm run db:seed      # demo company, and the first director; prints a one-time password
npm run dev          # http://localhost:3000
```

With no `DATABASE_URL`, the app uses an embedded Postgres stored in `./data`. Set `DATABASE_URL` to a Postgres server for real use; migrations run on start.

The demo company is built around today's date, so the dashboard always has something to show: orders at every stage, a machine breakdown, a blocked shop order, shipments in each state, overdue invoices, two weeks of muster and an overdue return. Every name in it is made up. It is created by `npm run db:seed`, or on first start when `SEED_DEMO=1` is set, and automatically on a preview deployment that has no `DATABASE_URL`.

## Sign-in and roles

Everyone signs in with email and password. Passwords are stored as scrypt hashes; the session is a signed, http-only cookie that lasts 12 hours. Five wrong passwords lock the account for 15 minutes. Changing or resetting a password, or switching a user off, ends their open sessions.

- The first director comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD` (or from `npm run db:seed`) and must choose a new password at first sign-in.
- Directors add users under **Settings**. The ERP makes a one-time password, shown once, that the user changes at first sign-in.
- Roles: `director` (everything, including P&L, finance, payroll, settings, users and PI overrides), `sales` (customers, leads, orders, PIs, blends), `coordinator` (orders, stock allocation, auction import, production, purchasing, shipping, staff list and muster), `taster` (approve blends, QC), `warehouse` (auction import, QC, allocation, production, purchasing, muster).

`SESSION_SECRET` (32+ random characters) is required for `next start` and on Vercel; without it sign-in fails. Make one with `openssl rand -hex 32` and put it in `.env.local`. The sign-in cookie is Secure only over https, so http://localhost and LAN addresses work; `COOKIE_SECURE=1` or `0` overrides.

## What it does

| Area | What it does |
| --- | --- |
| Auction import | Upload the OKLO **General Report** (.xlsx or .csv). All rows go to the price history; rows bought by Empire become lots at landed cost (price + 0.8% TBK levy + brokerage + handling) waiting for QC. Key: sale no + broker + broker lot, so re-imports add nothing. Enter OKLO's row count to check nothing was dropped. |
| Stock | Lots oldest first, QC result, standard per lot, stock by standard with value. Only QC-passed lots are used. |
| Blends | Recipes as shares of standard teas (must total 100%), cost from the lots FIFO would issue, estimate for any shortfall. Taster approval; any change needs approval again. Bulk and tea bag blends. |
| Customers and samples | Credit limit, outstanding, overdue, credit hold; sample log with courier and feedback. |
| Orders | Lines by blend and pack (sacks or tea bag cartons). Each line shows cost per kg (tea, packing, overhead, freight for CFR/CIF, finance) and margin against the minimum. |
| Pro forma invoice | Blocked on low margin, credit hold, overdue or credit limit. A director can override with a written reason, which is kept on the PI. Printable PI. |
| Stock allocation | All-or-nothing FIFO allocation after the PI; release puts stock back. Every movement is logged. |
| Tracker and follow-ups | Orders by stage and ship date, late orders highlighted, timeline of notes and events. Follow-ups are booked automatically (price a new enquiry next day, confirm the PI after 3 days, check the shipment 7 days after shipping) and closed by staff or the voice agent. |
| Directors' view | Monthly P&L upload per company (CSV or paste). Ratios side by side, gaps, and improvement flags: finance cost vs operating profit, overheads, product mix, bad-debt provision, break-even, exchange gains in the benchmark, equity. Seeded with May 2026 figures. |
| Dashboard | The kilo-flow band (bought, in stock, allocated, in production, packed, shipped), a needs-attention strip, and panels for stock age, the order book, machine load, cash, shipments, people, leads and compliance. |
| Production | Machines with capacity, downtime log (breakdowns, service, changeovers, cleaning) with a lockout reminder and a worst-machines ranking. Shop orders are scheduled backwards from the shipment's cargo cut-off less one day for inspection, on the least-loaded machine of the right type. A shop order cannot be released until its blend is approved and every packaging material is in stock. A breakdown re-plans the board and flags late jobs. Gantt board, utilisation and late or blocked flags. |
| Packaging and purchasing | Packaging items with reorder levels, bill of materials per pack size, suppliers, purchase orders (draft, ordered, received). Receiving a PO frees blocked shop orders. |
| Shipping | Shipments by container with vessel, cut-off, ETD and ETA. The five export documents (commercial invoice, packing list, certificate of origin, KEPHIS phytosanitary, TBK export permit) must be recorded before a shipment can be marked shipped. The TBK levy is worked out per line, with small value-added packs exempt. Marking shipped raises the customer invoices. |
| Finance | Receivables by age, payments, supplier bills (no bill can be approved without its eTIMS number), the Mombasa auction prompt dates, an eight-week cash view and post-costing of each order against its quote. |
| People | Staff (permanent, contract, casual), vacancies and applicants, the daily muster for casuals by shift and shop order, and a payroll preview (PAYE, NSSF, SHIF, housing levy) from a dated rate table kept in Settings. |
| Leads and compliance | Leads from trade fairs, the website, the voice agent and referrals through to a customer. The monthly KRA, NSSF, SHA, Tea Board and EPZA checklist plus licence renewals, with late items flagged. |
| Customer page | Each customer's private link shows their open orders, shipments, invoices and balance, and the voice agent. |
| API | `/api/v1/orders`, `lots`, `stock`, `follow-ups`, `directors` (signed-in users, read only); `/api/agent/*` for the voice agent. |

## ElevenLabs voice agent

Customers order by voice or chat from their own ordering page, and the agent follows up on open orders.

1. In **Customers**, create an ordering link for a customer and send it to them. The link works without a password but only for that customer; "New link" or "Turn off" stops an old one. Add the customer's phone number if the agent should recognise them on phone calls.
2. Set `AGENT_SECRET` (24+ random characters), `ELEVENLABS_AGENT_ID` and `PUBLIC_BASE_URL` on the server.
3. In ElevenLabs, create the agent with the prompt in `elevenlabs/agent-prompt.md` and the five webhook tools in `elevenlabs/tools.json` (replace `https://YOUR-ERP`, and store `AGENT_SECRET` as a secret sent in the `x-agent-secret` header).

What the agent can do: list approved blends and packs, read the customer's open orders and its own follow-ups, place an order (lines at the customer's stated price, everything else left for sales to price), give order status, and record follow-up outcomes or hand over to sales. It never sees costs, margins or other customers, and every order still goes through the PI rules. `POST /api/agent/due-calls` lists the follow-ups due for the agent with phone numbers, for an outbound calling run; outbound calling itself is not switched on in version 1.

## Data notes

- Demo lots, customers, staff, suppliers and prices are made up.
- Payroll and levy rates, compliance due days and licence dates are starting values. Check them with the accountant and KRA before relying on them; they can be changed in **Settings**.
- Sack sizes (25/50/60/65 kg) and packing costs are placeholders; change them in **Settings**.
- Seeded P&L: Kenya May 2026 in USD (finance cost for the month taken as operating profit less net profit; year to date operating profit 51K, finance cost 331K); Empire Teas May 2026 in LKR millions. Upload real monthly accounts to replace them.

## Development

```bash
npm test             # vitest: domain rules and services against an in-memory database
npm run typecheck
npm run build
npm run db:generate  # after changing src/db/schema.ts
```

Code layout: `src/domain` (pure rules: FIFO, blends, pricing, packs, auction parsing, P&L, scheduling, levy, payroll, compliance), `src/demo` (the demo company), `src/services` (database work), `src/app` (screens, server actions, API), `src/lib` (passwords, sessions), `drizzle/` (migrations).
