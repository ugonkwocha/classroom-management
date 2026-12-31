# Admissions 2E · Registration and family access

**2E.2A covers registration records and access. 2E.2B adds shared follow-ups on staging.** Later sections describe the agreed roadmap. Production and the current WordPress registration and thank-you pages stay unchanged.

## Try 2E.2B on staging

Open [Admissions → Registrations](https://staging.9jacodekids.com/admissions?view=registrations). Use a fictional registration and an inbox you control. Saving a contact or changing a reminder never sends a message.

1. **Find a family.** Search for a guardian, learner, phone or email. Filter by programme. Each registration has one row across siblings and batches. **Due now** puts the oldest outstanding reminder first. **Scheduled** shows future reminders. **Needs review** includes reported transfers, changed offers and family details that need checking. A family can appear in more than one filter. **Paid** shows registrations with all selections confirmed. **Closed** keeps previous cases accessible to staff.
2. **Hand over a conversation.** Check the last contact and staff history before following up on the shared WhatsApp number. Where a WhatsApp preference is available, copying a draft does not send or log anything. Confirm permission for this conversation. Choose **Log contact**, the channel, actual time and outcome. Try **Payment promised** and enter the agreed follow-up in West Africa Time. Another officer should see the same note, staff name and reminder after refresh. Parents cannot see these notes.
3. **Check reminders.** Admin and Super-admin can open **Follow-up settings** and select a programme. The starting interval is 24 hours. It applies after registration and after an attempt unless staff agree a specific date. Only **No response** and **Unreachable** count toward the default three consecutive unsuccessful attempts. A conversation resets the count. The last attempt closes reminders. Lowering the limit closes cases already at the new limit. Raising it leaves closed cases closed. The open queue refreshes every minute. Reminders appear in Admissions only.
4. **Record a transfer.** Use **Report transfer** to select the covered learners and batches. The same review applies if a parent reported a transfer or staff recorded one during intake. Check that only the remaining unpaid items are followed up. Admin checks the bank and handles the paid invoice as usual. **Return to unpaid** requires Admin or Super-admin and a reason. Never use this for confirmed selections.
5. **End or resume follow-ups.** **Close follow-up** needs a reason and preserves parent access. **Stop contact** suppresses reminders on current and future registrations using that guardian email. When a parent returns, Support can choose **Reopen follow-up**, confirm permission and record the reason. This resets attempts for that programme on this registration only. **Close registration access** separately ends registration access and is permanent for that record.

**Agreed dates.** If a parent promises to pay on Friday, logging a message on Wednesday leaves the Friday reminder in place. Staff can enter a different date to reschedule. Once the agreed time has passed, the next contact uses the programme interval unless staff set another date.

Follow-ups use CMS registrations, including earlier ones. WordPress intake, email notifications and WhatsApp conversations continue through their existing channels. No automated outreach, payment confirmation, enrolment, placement or seat reservation takes place in the queue.

## Try 2E.2A on staging

Use a fictional family and an inbox you control. Registrations are visible to Admissions staff on staging. No email is sent on save.

1. Open [Admissions → Registrations](https://staging.9jacodekids.com/admissions?view=registrations) as Customer Support, Admin or Super-admin. Choose **New registration** and check the primary guardian email. Ambiguous or restricted guardian profiles require review.
2. For a new guardian, enter a phone, contact preferences and two fictional learners. Include a birthday if known. Choose an open group programme, batch, course, time and estimated fee for each. Add a second batch to a learner if offered. Select an eligible same-fee alternative under **Allow changes at the same fee**. Staff review the options and rates in this stage.
3. Save and check the total. No official student, enrolment, payment or seat should be created. **Send verification link** sends a real email after confirmation. Open it in a different browser, select **Verify and continue** and change an unpaid selection. Refresh to check persistence. A new guardian sees this registration only.
4. Report one transfer. That selection should show **Payment reported** and leave the unpaid estimate. Other unpaid selections remain editable. The same rule applies when staff flag an earlier transfer on the form. Reporting does not confirm a payment. Refresh the staff view to see the activity.
5. Close the private session and try the same link again. A fresh link is required. Each link lasts 30 minutes and works once. A verified private session lasts one hour. Staff can issue a new link or **Close registration access** to end access to the test record. Closing keeps the history and existing enrolments.
6. Repeat with an existing test primary guardian. Use a learner from that family or add a prospective sibling. The authorised parent sees **Registrations** on the [family dashboard](https://staging.9jacodekids.com/parent). Their approved household permissions still apply. Check that the registration is unavailable to a different household.

**Optional Admin check.** For a new prospect who now has a confirmed CMS purchase, use **Link confirmed purchase** with its internal PUR reference. All the allocations must match. The action ends registration-only access and uses the approved family portal relationship. It does not create a payment or send a class email. Check that an unpaid sibling is still unpaid. Existing enrolled learners continue to get class details through the regular placement workflow.

These stages use available group classes and current CMS rates as reviewed estimates. Automatic pricing, eligibility and capacity rules (2E.2C) and cross-batch invoice matching (2E.2D) come next. The custom public WordPress form follows those stages. Keep using the existing live intake until the pilot.

## What a parent can do

Access follows each child's selection for a particular programme and batch. One family can have a placed child, a paid child awaiting placement and another unpaid selection at the same time.

| Stage | Parent experience | Admissions action |
|---|---|---|
| Registration submitted | See the submission acknowledgement and next steps. Verify email to return and manage the registration. | Save the registration and notify Support. Keep new learners out of the official student directory. Unpaid selections reserve no places. |
| Email verified, unpaid | View the relevant registration, manage eligible unpaid choices, see the amount due and report payment. | Recheck eligibility, batch availability and fees on every edit. Keep the change history and one shared follow-up record. |
| Transfer reported, including before registration | See that the academy is checking the payment. Avoid requesting another payment for the same items. | Pause reminders and protect the reported selections while staff investigate. A report or receipt alone cannot confirm payment. |
| Payment confirmed and matched | See confirmed enrolments and which selections are awaiting placement. Contact Support for changes to paid selections. | Link the verified family and reuse existing learner records. Create official records for newly paid learners only. Count paid places awaiting assignment towards capacity. |
| Class placement completed | Receive the class email. See the timetable, class link, assignments and available learning resources for that class. | Recheck class capacity and recipients, then send the assignment email on placement. Track delivery separately from placement. |

**Returning families keep their existing permissions and history throughout.** Support can register a returning family using existing records. Parents arriving through WordPress can verify their identity and choose from children they are authorised to manage. A new registration link must never grant access to an existing household just because an email address or phone number matches.

**Example.** A parent registers two new siblings and pays for only one child's batch. Only that child gets an official student record and a paid enrolment. Support follows up on the remaining selection. If the other child is already in the directory, their existing record stays intact. Only placement unlocks new class materials.

## Decisions that govern the workflow

1. **Registration and payment.** Support multiple children and multiple batches per child. Families may pay together or by batch. Preserve the link from every payment to the selections it covers. Count each transfer once. Admin checks bank records and issues the paid Zoho invoice. Admin or designated Support checks the match and activates the covered enrolments. A payer name alone is insufficient. Send ambiguous matches and amount discrepancies for review.
2. **Pricing.** Admin sets standard, sibling, multiple-batch and early bird rates per programme. Early bird is the lowest price and takes precedence while active. Discounts never stack. Apply the relevant sibling or multiple-batch rate after expiry. Evaluate each transfer on its verified payment date. Preserve the original quote and record any Admin exception, its reason and the resulting total. Show the deadline and subsequent price to the parent.
3. **Shared follow-ups.** Admin sets the first follow-up interval and maximum unsuccessful attempts per programme. The default is three attempts. Any available Support officer can see the last contact, record the channel, outcome, time and note, and schedule the next contact. Opening a WhatsApp draft does not count as contact. Stop reminders for confirmed items, retain closure reasons and respect requests to stop contact. Support can reopen a closed registration when the parent returns and retain its history.
4. **Changes and duplicates.** Verified parents may change eligible unpaid choices within the available offering. Never overwrite paid or review-pending items. Route uncertain duplicates to Support. Repeated submissions and edits must preserve a single registration history and avoid duplicate follow-ups. Support handles post-payment changes under the [existing transfer rules](ZOHO_INVOICE_TRIAL.md#transfer-a-group-learner-or-refer-an-exception).
5. **Eligibility and progression.** Admin configures requirements and automatic or manual approval per course for group and private classes. Check the course, batch and time offered. Preserve the current selection during exception review. Allow future consecutive courses to be planned while progression is pending. Admin can approve eligible learners in bulk and review individuals for progression, repetition, additional support, remedial lessons or an alternative course. No end-of-course assessments. Academic approval alone neither purchases nor assigns a place.
6. **Capacity.** Admin sets a programme policy with course overrides. At capacity, strict mode closes registration, waiting-list mode accepts interest without requesting payment, and flexible mode permits further paid demand and flags the need for extra classes. Never exceed the actual class limit when placing a learner. Show critical alerts on the dashboard and email Admin. Keep unpaid interest separate from the paid placement waitlist.
7. **Progressive account activation.** Verification enables limited registration access. Payment enables the relevant enrolment. Placement unlocks the relevant class. Apply these rules independently to each selection, including after a family returns or pays in stages.

## Proposed 2E.2 build order

| Work | Main change | How to verify |
|---|---|---|
| 1. Registration records and access | Store a registration and its child, course and batch selections separately from official enrolments. Give a new parent access only to the verified registration. | A new parent can return without a student record. A different household, a revoked guardian and an expired verification link cannot access the record. A returning parent retains authorised history. |
| 2. Shared Admissions queue | Add Registrations within Admissions, staff contact history, configurable reminders, closure, reopening and payment review. | Two officers can take turns on one case. Test a promised payment date, three unanswered contacts, a changed limit, reopening and a transfer reported before registration. |
| 3. Pricing, eligibility and capacity | Validate the selection and current offer on the server. Record decisions and surface critical exceptions. | Test all three capacity policies, concurrent attempts at the last place, an unavailable course, a missing prerequisite, a price expiry and an authorised exception. |
| 4. Paid invoice handoff | Match individual paid selections across batches and reuse the existing paid enrolment and placement workflow. | Test one invoice covering several batches, separate transfers, an uncovered sibling, an ambiguous payer and a repeat invoice. No duplicate revenue, learner or email. |

**First end-to-end staging exercise.** Use a fictional family with an inbox controlled by the academy. Save two selections, verify access, edit one, log a follow-up and report payment for one. Match it, place that learner and verify the class email. Sign back in and check that only the other selection still needs payment. Repeat with a returning family. Staging placement sends real email.

**Two policy details to test before publishing prices.** When sibling and multiple-batch rates differ, the proposed rule is to use the lower eligible rate. For separate transfers, confirm when a later booking qualifies an earlier one for a discount before making any retrospective price adjustment. The agreed payment-date rule still applies.

## Existing code and later stages

- The [parent access request](../app/api/parent-access/request/route.ts) and [parent dashboard](../lib/parent-dashboard.ts) depend on approved guardian links. Add a separate registration access check for prospective families. Preserve [household safeguards](HOUSEHOLD_RECOVERY.md).
- The [Zoho enrolment workflow](../lib/zoho-cms-admissions.ts) currently selects one programme and batch. Preserve [payment allocation accounting](../prisma/schema.prisma) when extending it across batches. An invoice can cover several selections, and a registration can be covered by multiple invoices.
- **2E.3** builds the custom CMS registration form for new and returning parents, including those who already paid.
- **2E.4** embeds the form on WordPress, extends [paid contact sync](../lib/fluent-crm-sync.ts) to registration contacts and sends one personalised Next Steps email with the family total or payment review message. Keep child data in the CMS. Preserve consent choices and existing marketing opt-outs. Keep the staff alert and prevent duplicate emails during the transition.
- **2E.5** checks the complete journey, including existing programme thank-you pages, advertising attribution and one Meta Lead per eligible registration. Test refreshes, retries, sibling selections and edits.
- **2E.6** pilots one programme before wider rollout. Keep the existing live forms and campaigns unchanged during development.
