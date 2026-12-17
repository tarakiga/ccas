# White-label bottleneck platform: design

Date: 2026-12-17. Status: draft for owner approval.
Working product name: "Throughline" (placeholder; the real name is still open and must be a single configuration value).

## 1. Intent

Turn the existing CCAS app (customs clearance tracking for one company) into a white-label platform that any organisation can configure for itself. Its purpose is to show an organisation where its work is stuck: every department's open work is visible, each late step has a named owner, and lateness escalates up a ladder until someone acts. Nothing about a customer is hardcoded: name, branding, branches, departments, roles, workflow steps, fields and option lists are all set by the customer's administrator.

Organisations start from a template that we author and maintain. The first release ships five:

1. Shipment tracking and customs clearance (the current CCAS workflow, 34 steps)
2. Import, inventory and fleet (multi-branch importers with stock and vehicles)
3. Contract requests and approval (flow guided by the owner's `ten_legal` Flutter app: requested, processed, signed; renew; terminate; register)
4. Project delivery and handover (building firms: milestones, snag list, handover)
5. Orders, production and stock (small manufacturers that sell: customer orders with line items, bills of materials, production orders, stock, delivery and installation, accounting package integration)

Why now: the owner is preparing a proposal for a prospect that makes and sells doors (one warehouse, two branches). Their stated need is "a system that covers the entire business so we can see overall operations". Template 5 and the Business overview serve them; the platform is meant to be sold to many organisations, not built for one.

The visual and behavioural specification is the reviewed mockup: `app/mockups/white-label-platform-mockup.html` (also hosted at https://logistics.docket.one/). Every screen, form, wording choice and rule in it is part of this design unless this document says otherwise. The full decision log behind it is in `.claude/agent-memory/amanda/project_white_label_direction.md` and the project memory; the decisions that matter for building are restated here.

## 2. Goals, non-goals, anti-goals

Goals
- Once platform staff have created an organisation and invited its administrator, the organisation can pick a template, configure it in the onboarding wizard, invite people and start tracking work the same day.
- Every open step has exactly one accountable owner, resolved by rule, and everyone in the organisation can see who holds late work.
- All five templates work end to end, including their template-specific features (inventory, fleet, contract register, snags, production, accounting integration).
- Data from an old system can be brought in through the shared CSV importer.
- One organisation can run several workspaces (one per template) sharing people, branches, departments, roles, option lists and branding.

Non-goals for this release
- Bookkeeping: ledgers, tax returns, bank reconciliation, payroll. These stay in the customer's accounting package.
- Purchasing and supplier orders, quotes, returns and credit notes from the order side, part deliveries, production capacity scheduling, labour time, work-in-progress valuation, serial or batch tracking, barcode scanning (all listed as gaps; later releases).
- Customers authoring their own templates. Only we author templates.
- Arabic and right-to-left layout (planned later; build so it can be added: no hardcoded strings in components).
- Native mobile apps. The web app must work on a phone for the people who use it there (drivers, workshop), but the mockup's desktop layouts are the priority.
- Stock held in the accounting package (the "Where is stock kept?" second mode). The setting is shown but only "Here" is supported; see section 7.

Anti-goals (failure even if it technically works)
- Anything specific to one customer baked into code: names, departments, steps, option values, branding.
- One organisation able to see another organisation's data, by any route.
- Staff entering the same progress twice (for example a workshop step ticked by hand and again on the production order).
- Hiding who owns late work, or letting work sit with no owner.
- A sidebar that scrolls, tables that scroll sideways at 1024px and above, or long forms that scroll instead of stepping (the mockup's layout rules).

## 3. Constraints

- Rebuild inside the existing app (owner's choice): `app/backend` (FastAPI, SQLAlchemy 2, Alembic, Postgres, Celery with Redis, Auth0) and `app/frontend` (Next.js 14 app router, React 18, Tailwind, TanStack Query, Zustand). Keep these frameworks.
- Keep the current design system: the Tailwind tokens and `components/ui` set, extended to match the mockup (which was drawn from them).
- The project is not yet under version control. Put it under git before the first code change, with a `.gitignore` that excludes `LightsailDefaultKey-eu-west-2.pem`, the plain-text test credentials file, `venv`, `node_modules`, `test.db`, `htmlcov` and build output. The owner has been told to move the key and credentials out of the folder.
- Existing routes in `backend/app/api/v1/dashboard.py` have no authentication; the rebuild replaces them and every new route requires sign-in and tenant scoping.
- Private data: never put organisation or user data in URLs or third-party requests beyond what an integration the administrator connected needs.

## 4. Approaches considered

1. **Rebuild inside the existing app (chosen by the owner).** Keep the repository, frameworks, deployment and the parts that work (sign-in, audit and alert plumbing, UI components). Replace the shipment-specific data model and screens with the configurable model; the current 34-step shipment workflow becomes template 1. Trade-off: almost every backend file changes, and old shipment-only assumptions must be removed deliberately rather than left to linger.
2. New codebase with the same tools next to the old one. Cleaner start, old app untouched as fallback, but hosting and deployment set up again. Not chosen.
3. New single-language codebase (Next.js for screen and server). Simpler hosting, but discards the working Python backend and background jobs that escalation, importers and integrations need. Not recommended.

## 5. What the owner has decided (build to these)

Organisation and people
- Departments and roles are one organisation-level list shared by all workspaces; a template adds what it needs and reuses what exists. One role per person, everywhere. One named head per department (a separate person from step owners). The old "divisions" concept is dropped. The old "Business unit" department is called "Commercial".
- A department or role in use cannot be removed until its work is reassigned. Branches and option values are archived, never deleted.
- Workspaces share people, branches, option lists, departments and roles, and branding.
- Names of owners of overdue work are visible to everyone. Metrics are open to everyone.

Workflow and items
- Branches share one workflow and targets within a workspace.
- Workflow edits are drafts until published and apply to new items only.
- Steps can run in parallel: each step lists the steps it follows. Steps with no stated predecessor follow the previous step.
- Owner resolution: role holder at the item's branch, then holder for all branches, then the step's alternate role, then the department head, then an administrator "unowned work" queue. Publishing is blocked if any step cannot resolve.
- A step is completed by its owner role, alternate role or department head; anyone else with administrator level completes "on behalf" with a logged reason. Reassign and reopen: department head or administrator. Send-back and reopen are allowed; backdating is flagged.
- "Waiting on external party" pauses escalation.
- Out of office, reassignment, and a successor when a person is deactivated.
- An item can have an item-level deadline per workspace (shipment default: 7 days after ETA, with a cost per day after).
- A key-date (ETA) change past the allowed number needs an administrator unlock with a reason.
- The model allows several item types per workspace; this release exposes one per workspace.
- First run shows a guided "create your first item" state, not sample data.

On time and escalation
- The on-time rule is configured during setup: working or calendar days; the clock starts from the previous step, item creation or a key date; a goal percentage. Changing it recalculates open items only; completed steps keep their result.
- On-time is reported per item and per step; automatic steps are excluded.
- Escalation ladder (editable per organisation): remind at target ("Due"); flag at 1 working day overdue ("Late"); department head at 2 days or 50% over target ("With department head"); management and critical at 5 days ("With management"). A level with nobody new to tell skips to "With management". A daily digest covers the first late level.
- Organisation-level working week, public holidays and time zone.

Templates and operations
- The shipment template ships with all 34 steps.
- Inventory: a stock ledger with no negative stock; ledger lines are never edited, only corrected by a new line; a count adjustment of 5% or more of stock on hand waits for the Warehouse head.
- Fleet: trip conflict checks; a vehicle sent to maintenance or overdue for service has its planned trips flagged "Needs reassignment", never cancelled.
- Contracts: lifecycle Requested, Processed, Signed with dates; reference `AGR/<initials>/<year>/<n>`; renew (linked chain) and terminate; register of signed contracts; "expiring soon".
- Projects: snag list; the handover step cannot complete while snags are open.
- Make and sell: customer orders with a "Line items" field type; bills of materials; production orders (start reserves materials and is blocked when short; record output posts finished goods in and components out, rejects as scrap; close); free stock = on hand minus reserved; the Business overview screen; invoices and payments through the accounting integration.
- Accounting: one package connected per organisation, in Admin, Integrations, shared by all workspaces. Packages not yet built are shown as "Coming soon".
- CSV importer shared by all data kinds; administrators only, except stock imports (level 2 and above); undo for 24 hours.
- English only for now.

## 6. Design

### 6.1 Tenancy and security
- Shared Postgres database; every tenant-owned row carries `organisation_id`.
- Postgres row-level security on every tenant table, keyed on a per-request session setting (`app.organisation_id`) set by a FastAPI dependency after authentication. Application queries also filter by organisation, so a missing policy fails closed in tests.
- Sign-in through Auth0, using Auth0 Organizations so each customer gets its own branded sign-in page and invitations. The platform's own `person` record (role, branch, department, permission level) is the source of authority; Auth0 holds identity only.
- Permission levels as in the mockup: level 1 (does own steps), level 2 (creates items, stock movements), level 3 (department head and configuration of operational data), administrator, auditor (read-only Audit trail and Integrations). A platform-staff level, outside any organisation, maintains templates.
- Every change to work items and configuration writes an audit entry with who, when, before and after.

### 6.2 Core data model (configuration)
- `organisation`: name, display name, tagline, logo, colours, time zone, working week, holidays, escalation ladder, product settings.
- `branch` (type: office, warehouse, showroom, site; archived flag), `department` (head person), `role` (department, level), `person` (role, branch or all branches, alternate, out-of-office dates, successor, status), `option_list` and `option_value` (archived flag; system lists from templates cannot be renamed).
- `workspace`: organisation, template code and version, name, branches used, reference format, deadline rule, on-time rule.
- `workflow_version` (draft or published, per workspace) containing `stage` and `step` (department, owner role, alternate role, predecessors, target rule, critical, automatic, required completion fields, kit behaviour such as "completed by production order").
- `field_definition` per workspace (type: text, number, money, date, option, person, line items, document; required; group/section; shown on create).

### 6.3 Core data model (work)
- `item`: workspace, reference, branch, values (JSONB validated against the field definitions), key dates, deadline, status, risk.
- `step_instance`: item, step, status (pending, open, waiting external, done, skipped), owner person resolved at open time and re-resolved on reassignment or deactivation, target date, completed by, on behalf reason, backdated flag, escalation level reached.
- `alert` and per-person acknowledgement; `digest` jobs.
- `audit_entry`.
- On-time and bottleneck metrics are computed from step instances; heavy aggregates may be cached in materialised views refreshed by background jobs.

### 6.4 Templates and kits
- Templates are versioned definition files in the repository (stages, steps, departments and roles, fields, option lists, rules, sample import files), loaded by a template registry. Creating a workspace copies the chosen template version into the organisation's own configuration, which the administrator can then edit as drafts.
- Template-specific behaviour lives in "kits": a backend module and a frontend module per template that plug into defined hooks (extra tabs on the item page, extra Operations tabs, step completion rules, overview and report sections, importer kinds, create-form extras). The core never refers to a template by name.
- Shared modules used by kits: inventory (items, locations = branches, ledger, reservations, bills of materials), fleet (vehicles, trips, maintenance), production orders, contract register, snags, accounting integration.

### 6.5 Background work (Celery)
- Escalation tick (every few minutes): recompute due and late states in organisation working time, raise alerts, send notifications.
- Daily digest per person.
- Integration sync (every 5 minutes per connected organisation): send queued invoices and customers, read back invoice numbers and payments, log every row, retry.
- Imports run as jobs with progress and a 24-hour undo record.
- Email notifications through the existing email setup (cost of volume to be watched).

### 6.6 Accounting integration
- A connector interface (connect, test, list their items and accounts, send customer, send invoice, send credit note, send stock value summary, read payments) with one implementation per package, an organisation-level connection record (credentials encrypted at rest, never shown again), mappings (products, branches, tax rates, accounts), a sync log and retry.
- What is sent and read is set per workspace (template 5 sends invoices and reads payments; others off by default).
- Losing the connection never blocks work: billing steps wait and escalate as normal, queued rows send when it returns.

### 6.7 Importer
- One importer for all kinds (branches, departments and roles, people, option values, holidays, workflow steps, open items, completed history, materials, bills of materials, opening stock, vehicles, products, open orders). Steps: file, match columns (saved as reusable templates), rules on a match, preview with per-row reasons, confirm, result. Rows that fail are downloadable with reasons. One audit entry per file; undo within 24 hours unless records changed since.

### 6.8 Frontend
- Rebuild the screens to match the mockup: sign-in, onboarding wizard (six steps, template picker), first run, Insights (Overview where the template has one, Bottlenecks, Metrics, Reports), My work (with Alerts), items list and item page (Overview, Workflow, Documents, By department, Activity), Operations (Inventory, Production, Fleet as the template enables), Admin (organisation and workspace sections as in the mockup), Profile, Audit trail, How-to guide.
- Forms follow the mockup's rules: one form per thing for add and edit; step forms for long forms (fit, then two columns, then steps of at most six fields, review step on create when there are three or more sections); errors under fields; audit on save.
- Layout rules: sidebar of at most five items that never scrolls; no sideways scroll at 1024px and above; pinned action bars on wizard and picker pages.
- All user-visible strings go through a message catalogue so Arabic can be added later.

### 6.9 Existing data
- The current shipment data and users, if any exist outside development, are migrated into one organisation with a "Vehicle shipments" workspace made from template 1. Old tables are dropped once the migration is verified.

### 6.10 Testing
- Backend: unit tests for owner resolution, working-time calculation, on-time rules, escalation, stock ledger (no negative stock, reservations), production postings, importer validation, and tenant isolation (a test per table that a second organisation cannot read or write it).
- Frontend: component tests for the form framework; Playwright end-to-end tests for onboarding, create and complete an item in each template, production start to close, import with undo, and integration connect and send against a fake connector.

## 7. Calls made by Claude (owner has not seen these; check them)

From the mockup review:
1. Workshop progress is entered once. A production order is itself a tracked item with its own workflow (Cutting, Assembly, Finishing, Quality check), owned by workshop roles, so workshop bottlenecks show in Insights like any other step. The customer order no longer carries those steps: it shows one "In production" step linked to its production orders, which completes when they are all closed; "Materials reserved" completes on start, as in the mockup. One production order per made product line on a customer order. (This departs from the mockup, where Cutting to Finishing were hand-ticked steps on the customer order and output was recorded separately.)
2. Finished goods in stock are reserved for a customer order when it is confirmed, so two orders cannot claim the same doors.
3. Customers are a simple record (name, phone, address, accounting match), not free text, because invoices and payment matching need it.
4. The "stock kept in the accounting package" mode is not built in this release; the option is shown as not available.
5. Integrations: the connector framework plus the packages we can verify are built; any package whose API cannot be confirmed stays "Coming soon". Which to build first is an open question (section 8).

From the builder check:
6. Each organisation is reached at its own subdomain (`<org>.<platform domain>`), which brands the sign-in page before sign-in and goes into every email link. Customers' own domains come later.
7. Stock, products, materials, customers and vehicles belong to the organisation, not to a workspace: one stock ledger per organisation across all its workspaces, matching the shared branches and the organisation-level accounting connection. (The mockup kept them per workspace only as a drawing convenience.)
8. The escalation ladder and on-time rule have an organisation default that each workspace can override, as the mockup's Admin "This workspace" section shows.
9. Emails go from the platform's sending domain with the customer's name as the sender name. Sending from a customer's own domain comes later.
10. A new template version is not pushed to existing workspaces; they keep the version they were created from. Upgrading existing workspaces comes later.

From earlier rounds (Amanda's calls, kept unless the owner objects): signed contracts open as a record view, not a full item page; imports are administrator only except stock; imported materials with no stock do not raise low-stock alerts until a first quantity exists; people imported can be invited later rather than emailed at once; bulk update of items is left out; the "View as team member" persona is a mockup device, not a product feature.

## 8. Owner answers (2026-12-17) and what remains open

Answered:
- Organisations are created by platform staff, who invite each organisation's first administrator. No public sign-up, plans, trials or billing in this release. This needs a small platform-staff console: create organisation (name, subdomain), invite first administrator, see organisations, load template versions.
- No target date yet. Build order: platform core first, then the five templates with template 5 (orders, production and stock) first, each template shippable on its own.
- Hosting stays on the current AWS Lightsail setup.

Still open (do not block starting; each must be settled before the step that needs it):
1. Which accounting package connector is built first. Until decided, the integration work builds the connector framework, the Admin screens and a fake connector used in tests; the first real connector is built once the package is chosen and its API documentation is in hand (Daftra's could not be found).
2. Whether the current app holds real shipment data or users that must be carried over. Settle before the old shipment tables are removed; until then they are left in place.
3. The platform's domain name (organisations live at `<org>.<platform domain>`). A configuration value; needed before the first deployment, with a wildcard DNS record and certificate on Lightsail.
4. The product name (placeholder "Throughline"), also a configuration value.

## 9. Left to the builder

- Exact table and column names, indexes, API shapes, and how kits register hooks.
- Caching and materialised views for metrics.
- Order of work, provided the platform core (organisation, people, workflow engine, escalation, items, admin, audit) comes before any kit, and each template is shippable on its own.
- Library choices within the existing stack (for example CSV parsing, encryption of stored credentials, a form state library).
- How the message catalogue is structured.
