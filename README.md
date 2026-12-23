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

## Permanent rate workbook

- Open **Admin → Manage workbook** to create and maintain the shared quotation rate sheet. Add rows or paste cells from Excel, then save the draft. Each row needs a unique **Code**, **Description**, **Unit**, and **Rate** in INR. **Area** and **Project type** are optional search fields.
- The Excel library keeps each uploaded original privately. Preview a worksheet and choose **Load into rate draft** to import rows. The first row of the selected worksheet needs the same headers. Formula-based rates use the values saved by Excel. Recalculate and save the workbook before uploading it. For full Excel features, download the original, edit it in Excel, and upload the new version. The in-app draft is also available as an XLSX file.
- Put package features, included integrations, and significant exclusions in **Description**. For example, `WEB-START` can describe a five-page website with Razorpay checkout and separately billed hosting, with the rate set per project.
- Save and publish the draft. In the quotation chat, ask “What is included in WEB-START?” or type “Add 1 WEB-START from workbook.” You can also browse **Published rates** beside the composer. The chatbot reads published rows. Saved drafts and source workbooks are admin-only. An existing quotation keeps the price that was applied when it was drafted.

## Account administration

Open **Admin → Invite an account**, then enter a name and email and choose Employee or Administrator. P3Q emails a welcome message and the link to that role's sign-in page. Invitees request a fresh six-digit code each time they sign in. Each code expires after ten minutes or one use. Removing an account revokes its sessions and permissions while retaining attribution on past quotations and audit events. Only a different active administrator can remove an administrator account.

Preview pages carry the current user's watermark. Screenshot and recording requests record administrative policy decisions. Enforcing OS or third-party capture restrictions and reporting their events requires a managed device or a native integration.
