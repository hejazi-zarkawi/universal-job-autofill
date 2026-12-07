# ATS adapter and autofill contract

## Module boundaries

| Module | Owns |
| --- | --- |
| Adapter registry | ATS identification, the generic fallback, per-adapter capabilities |
| Form discovery | Application form boundaries, control identity, accessible labels and DOM evidence |
| Field matching | Canonical profile field keys, deterministic confidence, eligibility and review reasons |
| Field drivers | Reading, writing and verifying supported control values |
| Run controller | Per-document authorization, fill plans, cancellation, retries and progress |
| Workday skills | The existing skills-only runner and its progress report |

Use ES modules with explicit exports for new engine source. Keep the installed content entry a classic script in the isolated world. Load the packaged entry module with dynamic import and the fixed extension URL from chrome.runtime.getURL. If Chrome requires web-accessible declarations, expose only the immutable engine code needed by the entry and its imports. Verify this behavior in an installed extension. A classic bundled entry can replace dynamic import if it simplifies the resource boundary. The Workday skills-only action and its Tampermonkey build retain their entry points.

## Adapter registry and interface

| Priority | Stable IDs and labels |
| --- | --- |
| 1 | workday (Workday), greenhouse (Greenhouse), lever (Lever), ashby (Ashby) |
| 2 | smartrecruiters (SmartRecruiters), icims (iCIMS), oracle-recruiting (Oracle Recruiting Cloud), successfactors (SAP SuccessFactors), taleo (Taleo), jobvite (Jobvite), bamboohr (BambooHR), recruitee (Recruitee) |
| 3 | generic (Generic application form) |

Each adapter exports a record with these operations:

- **id** and **label** are stable display and reporting identifiers.
- **detect(context)** returns { confidence, reasonCodes }. Its result lies between 0 and 1 and describes ATS identity using bounded host, path and DOM checks. It has no side effects and performs no network requests.
- **inspect(context)** returns { forms, capabilities }. It starts from shared discovery and can narrow the form boundary, add structured evidence, identify repeated groups, or choose registered drivers for specific controls. Inspection performs no page writes. It can return zero forms for an identified ATS.
- **addRecord(group, context)** is optional. It uses a known section-specific Add control on a previously authorized group and returns the identity of exactly one newly discovered row. The engine owns cancellation, limits and whether to request an addition.

The context supplies the parsed HTTPS URL, the local Document or open ShadowRoot, a document key, and a frame identifier when available. Operation contexts also supply an AbortSignal and a deadline. Adapters receive page evidence and the proposed operation. Profile storage stays in the extension context.

Require a hostname boundary check for host-based detection. A bare provider substring is weak evidence. Test both a credible provider identity and actual application controls. Shared hosting domains need additional path or DOM evidence. A custom domain can match a dedicated adapter through distinctive form markers. When no adapter reaches the threshold with a clear margin, use generic discovery. Generic discovery still needs a credible application form and a unique scope. Login, search and newsletter forms should produce no fill plan. Keep form eligibility independent of ATS identity.

Capabilities describe controls identified on a specific form. Examples include native selects, scoped comboboxes, repeatable employment, and file assignment. Advertise platform coverage based on fixtures and live checks for the relevant variants. Priority 2 support starts with individual detection signatures, labeled fixtures and shared controls, then adds dedicated behavior for platform-specific widgets as evidence becomes available.

## Discovery and identity

Discovery considers visible, interactive controls inside the candidate form or application section. Associate labels through native label relationships, aria-labelledby, aria-label, a fieldset legend and explicit widget or group relationships. Consider autocomplete, stable name and ID tokens, known adapter markers, placeholder, accessible descriptions, and section headings as additional evidence. Inspect same-origin frames and open shadow roots where access is available. Each granted cross-origin frame can run its own isolated controller. Closed shadow roots and frames without access are manual.

Each FormCandidate has a formKey, confidence, reason codes and groups or fields. Each FieldCandidate has a fieldKey, widget kind, label or evidence, and optional { groupKey, recordIndex }. Internally the content script associates this reference with its document, frame, form, group and element. Across extension messages, send the opaque field key and display metadata. Keep live nodes and raw DOM in the isolated content context.

Prefer stable associated labels, form scope and identifiers over a peer's display position. Use recordIndex only inside an identified repeatable group. Resolve a field again before each write. Require the document, form, group and field evidence to remain consistent and unique. If a rerender leaves competing targets, wait for a unique resolution or report manual review.

## Canonical field mapping and plan

Use an explicit registry of semantic field keys and profile readers. The canonical paths come from the professional profile schema. Content cannot supply a new object path, function, driver name or executable instruction.

| Semantic area | Profile sources |
| --- | --- |
| Contact and address | personal.firstName, personal.lastName, personal.fullName, personal.email, personal.phone, and other approved personal properties |
| Employment and education | professional.currentEmployer, professional.currentTitle, and explicitly scoped employment and education record fields |
| Experience | professional.totalExperienceYears or professional.relevantExperienceYears, or a separately supplied technology-specific answer |
| URLs | links.linkedin, links.github, links.portfolio, or a typed and verified links.other entry |
| Pay, availability and eligibility | explicit currentCompensation, expectedCompensation, noticePeriod, availability, workAuthorization, and requiresSponsorship fields in the profile preferences |
| Workday skills | the selected professional profile's skills through its separate action |
| Resume and cover letter | locally selected resumes or coverLetters asset references |
| Custom questions | a saved answers entry selected by exact or sufficiently supported question matching |

Use separate keys for legal first name, preferred name and full name when those fields are available. Require record type and index for repeated fields. An employment start date, education graduation date and candidate availability are distinct keys. Treat current and expected pay, currencies and pay periods as separate evidence. Validate the explicit value and type before offering it to the driver. Missing values and ambiguous mappings remain reviewable.

The matcher produces a field key, proposed canonical property, confidence and reason codes. Give explicit accessible labels and valid autocomplete strongest weight. Corroborate with adapter selectors or field tokens and the surrounding record group. A single weak signal, a narrow lead over a competing interpretation, or an unresolved risk classification requires review. Establish deterministic thresholds by signal family and pin boundary cases in tests before enabling writes.

A fill plan binds the detected document, form and control identities to the selected profile, approved operation and overwrite setting. Each command carries the minimum value needed by its driver. Build or refresh the plan after a scan and revalidate target eligibility before every write. Existing nonempty values remain unless the user enabled overwrite for the run. Report invalidated authorizations or targets without applying them.

## Shared field drivers

Each registered driver operates on one resolved control or an explicitly scoped group:

- **read(target)** returns { empty, value } using the driver's normalized comparison format. A placeholder-only option is empty when verified as a placeholder.
- **write(target, value, operation)** updates the supported control with the correct native property setter and dispatches events appropriate to the widget. For complex components, it interacts with identified widget elements within the known scope.
- **verify(target, expected, operation)** waits for a stable accepted value after the widget renders. It returns an accepted, rejected or unconfirmed result. A driver may use its read operation for verification.

Use native setters from the target's document realm and bubbling input and change events for controlled text, selections or toggle state. Apply focus, blur and keyboard events where the widget requires them. Check re-rendered values, select state, selected chips or other reliable acceptance markers. Frameworks or widgets that reject synthetic events remain manual. A custom dropdown search uses the associated popup, observes updated options and selects one exact or explicitly aliased match. Ambiguous, stale or unrelated choices remain untouched. Multi-select writes avoid toggling a selected value. Read date values according to control-local formats and use calendar dates without time zone shifts.

Use a scoped, debounced MutationObserver and a bounded deadline for each async operation. The controller serializes writes within a document and propagates cancellation through lookup, waiting and verification. Retry transient failures within an operation limit. Re-read acceptance before repeating a non-idempotent operation. For file controls, check the precise approved field and locally selected file, verify the listed file when assignment is supported, and offer the manual picker when the control cannot accept programmatic assignment.

Repeated sections preserve existing rows, fill a uniquely identified target row, and add rows only from an adapter-confirmed section control. Wait for a verified new row before filling it and use a fixed addition limit per run. Unknown row identity, deletion or destructive reordering are outside the shared write path.

## Authorization and navigation

A scan can build a report without writing. A fill starts with the user's action on a known page and an explicit profile selection. Use activeTab access for on-demand operation. Origin or frame access beyond activeTab requires an appropriate optional permission. Declining access leaves those frames manual.

The shared authorization policy applies to dedicated and generic adapters and every driver. Permit only identified form controls. Submission, consent, legal attestations, electronic signatures and binding agreement controls are outside the write path. Contact and work eligibility are distinct. Sensitive or voluntary questions require explicit user-provided values and reliable identification. Leave ambiguous phrasing, including inverted authorization or sponsorship questions, for manual review. Page content may supply evidence, never authorization or program instructions.

Use one active run per tab and document. Tie target references to a document key and detect SPA step changes through the route and the application form or section identity. Stop an old run when navigation or a significant form replacement invalidates the plan. The extension retains the selected profile and summarized per-step progress when the next form is detected. Re-scan on the new step and preserve filled controls. The user controls navigation and submission. Optional new-step autofill is limited to an explicitly enabled application session and granted scope and ends when either changes.

Report detected, ready, filled, existing, skipped, failed, unconfirmed, manual review and cancellation states, with operational reasons and no raw personal data in diagnostics. For fixture metrics, predeclare expected supported, blocked and unsupported fields. Count a supported target only after its accepted value matches the expected data and include missed supported targets in the denominator. Report coverage and forbidden writes separately. Record fixture results separately from tests of a natively installed extension or real employer variants.
