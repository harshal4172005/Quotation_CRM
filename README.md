# P3Q Operations

Quotations is the first module in the P3Q company workspace. Employees create and revise drafts by chat, workbook import, or manual editing. Administrators review quotes and approve individual document downloads.

## Run locally

Install Node.js 22.13 or later and run `npm ci`, `npm test`, and `npm start`. The default origin is `http://127.0.0.1:8181`. See [Oracle operations](deploy/OPERATIONS.md) for administrator setup, environment variables, release and backup procedures.

## Quotation workflow

1. Enter the client, items, unit rates in INR, GST, delivery, validity, and payment terms. The assistant reports missing fields. Preview totals use server-side paise arithmetic.
2. Import a workbook by adding **Description**, **Quantity**, and **Rate** headers to its first sheet. The import replaces the current line items. Review imported details before submitting. TXT and CSV attachments can be reviewed in the message composer before sending.
3. Submit a completed quotation. An administrator can return it for changes or approve it. Approval locks its contents.
4. Request the approved quote's PDF. An administrator can grant or revoke access for the requesting employee and that specific quote. Grants expire after 24 hours. Denied attempts and decisions appear in the activity log.

The assistant uses configured providers in order and falls back to local extraction for common input patterns. Configured providers receive the current quotation and the message being processed. Manual editing is available for all quotation fields.

The quotation assistant uses NVIDIA Nemotron first when configured. It matches project scope to published regional prices, proposes starting estimates and asks for missing scope details. For Shopify, it separates storefront and payment integration and flags bespoke theme work for review. Suggested commercial terms require explicit acceptance. Provider calls have time limits and the catalog rules remain available if the model is slow.

The sales conversation asks one question at a time in everyday language. Once a client is identified, its quotation conversation updates the matching lead with scope, timeline, budget, contact and qualification stage. Unknown tax and bespoke work require review. The employee composer does not require browsing a rate list.

The quotation page includes conversation history, a focused chat composer and a live proposal preview. On smaller screens, use the tabs to switch between them.

## Permanent rate workbook

- Open **Admin → Manage workbook** to create and maintain the shared quotation rate sheet. Add rows or paste cells from Excel, then save the draft. Each row needs a unique **Code**, **Description**, **Unit**, and **Rate** in INR. **Area** and **Project type** are optional search fields.
- The Excel library keeps each uploaded original privately. Preview a worksheet and choose **Load into rate draft** to import rows. The first row of the selected worksheet needs the same headers. Formula-based rates use the values saved by Excel. Recalculate and save the workbook before uploading it. For full Excel features, download the original, edit it in Excel, and upload the new version. The in-app draft is also available as an XLSX file.
- Put package features, included integrations, and significant exclusions in **Description**. For example, `WEB-START` can describe a five-page website with Razorpay checkout and separately billed hosting, with the rate set per project.
- Save and publish the draft. In the quotation chat, ask “What is included in WEB-START?” or type “Add 1 WEB-START from workbook.” You can also browse **Published rates** beside the composer. The chatbot reads published rows. Saved drafts and source workbooks are admin-only. An existing quotation keeps the price that was applied when it was drafted.

## Account administration

Open **Admin → Invite an account**, then enter a name and email and choose Employee or Administrator. P3Q emails a welcome message and the link to that role's sign-in page. Invitees request a fresh six-digit code each time they sign in. Each code expires after ten minutes or one use. Removing an account revokes its sessions and permissions while retaining attribution on past quotations and audit events. Only a different active administrator can remove an administrator account.

## Regional pricing knowledge

In **Admin → Manage workbook → Pricing knowledge base**, publish the P3Q pricing workbook. The importer extracts active service scope, regional opening prices, country routing and discovery questions. Private pricing fields and workbook instructions are excluded from the live index. An upload replaces the active retrieval version after successful validation.

In the quotation assistant, ask “What is the opening price for a corporate website in India?” The answer cites worksheet rows. Type “Add 1 WEB-01 from knowledge base” to add the exact opening price in the selected currency. Different currencies require separate drafts. Monthly services appear under a separate total. Complex or unmapped pricing can be reviewed manually before quoting.

The pricing workspace lists imported services and regional prices. Administrators can search and filter prices, edit rates and publish a new version. Existing quotation line items retain their saved rates. Upload a validated workbook to replace the knowledge base with a new version.

Use **Edit details → Proposal details** to enter deliverables, assumptions and exclusions for the branded PDF. The PDF includes the quotation's own commercial terms and an acceptance area.

Preview pages carry the current user's watermark. Screenshot and recording requests record administrative policy decisions. Enforcing OS or third-party capture restrictions and reporting their events requires a managed device or a native integration.

## Lead register

Open **Leads**, create or select a client, and answer the next question. You can also enter labeled facts such as `Contact: Priya Shah; Email: priya@example.com; Role: Operations` or `Project: Online store; Area: Surat; Budget: INR 200000`. A later answer can add the active contact's email. Add another named contact to record a different person at the same client. New field labels become Excel columns.

Quotation client details and supported contact updates are also recorded in the lead register. Each client has one record, with separate contacts and an attributed conversation history. Existing client records are shared with additional employees by an administrator under **Leads → Access and backup**. Administrators can download the complete register as an Excel workbook with Leads, Contacts and History sheets. Employees can see records they own or have been granted access to.

Database snapshots also produce a separate timestamped lead-register XLSX from the same snapshot. Both files stay in the protected backup directory and follow the existing retention policy. Lead data is entered from actual conversations. The application does not generate or scrape contact details.

The interface uses the P3Q Doppler mark supplied in the design reference. The watermark is visible on the quotation preview. Approved PDF downloads retain the branded header.
