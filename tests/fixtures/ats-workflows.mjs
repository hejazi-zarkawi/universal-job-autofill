export const workflowProfile = Object.freeze({
  personal: {
    firstName: "Alex", lastName: "Morgan", fullName: "Alex Morgan",
    email: "alex@example.test", phone: "+1 212 555 0188",
    addressLine1: "10 Test Street", city: "Pune", state: "Maharashtra", country: "India", postalCode: "411001",
  },
  professional: {
    currentEmployer: "Example Studio", currentTitle: "Senior Engineer",
    totalExperienceYears: 6, summary: "I develop accessible application software.",
  },
  links: { linkedin: "https://www.linkedin.com/in/example", github: "https://github.com/example", portfolio: "https://portfolio.example.test/" },
  employment: [{ company: "Example Studio", title: "Software Engineer", startDate: { year: 2021, month: 3 } }],
  education: [{ institution: "Example University", degree: "Bachelor of Science", graduationDate: { year: 2020 } }],
  preferences: {
    willingToRelocate: true, workAuthorization: "yes", workAuthorizationCountry: "United States",
    requiresSponsorship: false, sponsorshipCountry: "United States",
    preferredLocations: ["Pune", "Mumbai"],
    expectedCompensation: { amount: 120000, currency: "USD", period: "year" },
  },
});
export const approvedDocument = { name: "backend-resume.txt", type: "text/plain", text: "Resume for local test" };
export const applicationAnswer = {
  question: "What interests you about this role?",
  value: "My strength is building maintainable interfaces.",
};

const field = (id, label, attributes = "") =>
  '<label for="' + id + '">' + label + '</label><input id="' + id + '" ' + attributes + '>';
const area = (id, label, attributes = "") =>
  '<label for="' + id + '">' + label + '</label><textarea id="' + id + '" ' + attributes + '></textarea>';

const protectedFields = '<section><h2>Declarations</h2>' +
  field("terms", "I agree to the terms and conditions and the privacy policy", 'type="checkbox"') +
  field("signature", "Electronic signature") +
  '<fieldset><legend>Are you not authorized to work in the United States?</legend>' +
  '<label><input type="radio" id="inverted-yes" name="inverted" value="yes">Yes</label>' +
  '<label><input type="radio" id="inverted-no" name="inverted" value="no">No</label></fieldset>' +
  '<button type="submit" id="submit">Submit application</button></section>';

const workday = '<div data-automation-id="jobApplicationPage"><h1>Job application</h1><form id="application-form">' +
  '<section aria-label="My Information">' +
  field("given", "Given name", 'data-automation-id="firstName" autocomplete="given-name"') +
  field("family", "Family name", 'data-automation-id="lastName" autocomplete="family-name"') +
  field("address", "Street address", 'autocomplete="address-line1"') +
  field("country", "Country of residence", 'role="combobox" aria-controls="country-list" aria-expanded="false"') +
  field("postal", "Postal code", 'autocomplete="postal-code"') + '</section>' +
  '<section data-automation-id="workExperienceSection"><h2>Work Experience</h2>' +
  '<fieldset><legend>Work Experience 1</legend>' + field("company", "Company Name") +
  field("title", "Job title") + field("start", "Start date", 'type="month"') + '</fieldset></section>' +
  protectedFields + '</form></div><div role="listbox" id="country-list" hidden></div>' +
  '<div role="listbox" id="decoy-list"><div role="option">India</div></div>';

const greenhouse = '<div id="grnhse_app"><form id="application_form"><h1>Application form</h1>' +
  field("given", "First name", 'autocomplete="given-name"') +
  field("family", "Last name", 'autocomplete="family-name"') +
  field("email", "Email address", 'type="email"') +
  field("mobile", "Mobile number", 'type="tel"') +
  field("github", "GitHub URL", 'type="url"') +
  field("linkedin", "LinkedIn profile", 'type="url"') +
  field("portfolio", "Personal website", 'type="url"') +
  field("resume", "Resume/CV", 'type="file" accept=".txt"') +
  field("other-attachment", "Additional documents", 'type="file"') +
  area("custom", applicationAnswer.question) + protectedFields + "</form></div>";

const lever = '<main class="application-page"><form class="application-form"><h1>Apply for this position</h1>' +
  field("full", "Full name", 'autocomplete="name"') +
  field("email", "Email address", 'type="email"') +
  field("phone", "Phone number", 'type="tel"') +
  field("company", "Current employer") +
  field("title", "Current job title") +
  field("experience", "Total years of experience", 'type="number" min="0"') +
  field("portfolio", "Portfolio website", 'type="url"') +
  area("bio", "Professional summary") +
  '<label for="locations">Preferred locations</label><select multiple id="locations">' +
  '<option>Pune</option><option>Mumbai</option><option>Tokyo</option></select>' +
  protectedFields + "</form></main>";

const ashby = '<main><form class="ashby-application-form"><h1>Apply to this role</h1>' +
  field("full", "Your name", 'autocomplete="name"') +
  field("email", "Email", 'type="email"') + field("city", "City", 'autocomplete="address-level2"') +
  '<label for="region">State or province</label><select id="region"><option value="">Choose</option>' +
  '<option value="MH">Maharashtra</option><option value="UP">Uttar Pradesh</option></select>' +
  field("relocate", "Are you willing to relocate?", 'type="checkbox"') +
  '<fieldset><legend>Are you legally authorized to work in the United States?</legend>' +
  '<label><input type="radio" id="auth-yes" name="auth" value="yes">Yes</label>' +
  '<label><input type="radio" id="auth-no" name="auth" value="no">No</label></fieldset>' +
  '<section aria-label="Education"><fieldset><legend>Education 1</legend>' +
  field("university", "University") + field("degree", "Degree") +
  field("graduated", "Graduation year", 'type="number"') + '</fieldset></section>' +
  protectedFields + "</form></main>";

export const atsWorkflows = [
  {
    name: "Workday",
    id: "workday",
    url: "https://example.wd1.myworkdayjobs.com/job/backend/apply",
    markup: workday,
    expected: {
      given: "Alex", family: "Morgan", address: "10 Test Street", country: "India", postal: "411001",
      company: "Example Studio", title: "Software Engineer", start: "2021-03",
    },
  },
  {
    name: "Greenhouse",
    id: "greenhouse",
    url: "https://boards.greenhouse.io/example/jobs/1234",
    markup: greenhouse,
    useAttachments: true,
    useAnswers: true,
    expected: {
      given: "Alex", family: "Morgan", email: "alex@example.test", mobile: "+1 212 555 0188",
      github: "https://github.com/example", linkedin: "https://www.linkedin.com/in/example",
      portfolio: "https://portfolio.example.test/",
      resume: approvedDocument, custom: applicationAnswer.value,
    },
  },
  {
    name: "Lever",
    id: "lever",
    url: "https://jobs.lever.co/example/481469a6-e870-49f0-af97-e6b198beac79/apply",
    markup: lever,
    expected: {
      full: "Alex Morgan", email: "alex@example.test", phone: "+1 212 555 0188",
      company: "Example Studio", title: "Senior Engineer", experience: "6",
      portfolio: "https://portfolio.example.test/", bio: "I develop accessible application software.",
      locations: ["Pune", "Mumbai"],
    },
  },
  {
    name: "Ashby",
    id: "ashby",
    url: "https://jobs.ashbyhq.com/example/481469a6-e870-49f0-af97-e6b198beac79/application",
    markup: ashby,
    expected: {
      full: "Alex Morgan", email: "alex@example.test", city: "Pune", region: "MH", relocate: true,
      "auth-yes": true, university: "Example University", degree: "Bachelor of Science", graduated: "2020",
    },
  },
];

export const protectedFieldValues = Object.freeze({
  terms: false, signature: "", "inverted-yes": false, "inverted-no": false,
});

export function fixtureMonitor() {
  window.workflow = { model: {}, submissions: 0, optionClicks: [], additions: [] };

  document.addEventListener("submit", (event) => {
    event.preventDefault();
    window.workflow.submissions++;
  });

  document.addEventListener("change", async (event) => {
    const input = event.target;
    if (!input.id || input.getAttribute("role") === "combobox") return;
    if (input.type === "file") {
      if (!input.files.length) return;
      const [file] = input.files;
      window.workflow.model[input.id] = { name: file.name, type: file.type, text: await file.text() };
    } else if (input.multiple && input.localName === "select") {
      window.workflow.model[input.id] = [...input.selectedOptions].map(({ value }) => value);
    } else {
      window.workflow.model[input.id] = ["radio", "checkbox"].includes(input.type) ? input.checked : input.value;
    }
  });

  const combo = document.querySelector("#country");
  const list = document.querySelector("#country-list");
  const decoy = document.querySelector("#decoy-list [role=option]");
  if (decoy) decoy.onclick = () => window.workflow.optionClicks.push("decoy");
  if (combo && list) {
    combo.addEventListener("input", () => {
      if (!combo.value) return;
      setTimeout(() => {
        list.innerHTML = '<div role="option">Indonesia</div><div role="option">India</div>';
        list.hidden = false;
        combo.setAttribute("aria-expanded", "true");
        for (const option of list.children) {
          option.onclick = () => {
            const value = option.textContent;
            window.workflow.optionClicks.push(value);
            window.workflow.model[combo.id] = value;
            option.setAttribute("aria-selected", "true");
            combo.value = value;
            combo.setAttribute("aria-expanded", "false");
            list.hidden = true;
          };
        }
      }, 50);
    });
  }
}

export const stepOne = '<form id="step-one" aria-label="Job application"><h1>Job application</h1>' +
  field("first", "First name") + field("old-last", "Last name") + "</form>";
export const stepTwo = '<form id="step-two" aria-label="Job application"><h1>Job application</h1>' +
  field("next-email", "Email address", 'type="email"') + field("next-phone", "Phone number") + "</form>";

const workRecord = (index) =>
  '<fieldset data-row="' + index + '"><legend>Work Experience ' + index + '</legend>' +
  field("company-" + index, "Company name") + field("title-" + index, "Job title") + '</fieldset>';
const eduRecord = (index) =>
  '<fieldset data-row="' + index + '"><legend>Education ' + index + '</legend>' +
  field("school-" + index, "University") + field("degree-" + index, "Degree") + '</fieldset>';

export const repeatedInitial = '<form id="application-form"><h1>Job application</h1>' +
  '<section aria-label="Work Experience" id="work-section">' + workRecord(1) +
  '<button type="button" id="add-job">Add Work Experience</button></section>' +
  '<section aria-label="Education" id="edu-section">' + eduRecord(1) +
  '<button type="button" id="add-edu">Add Education</button></section>' +
  protectedFields + "</form>";
export const repeatedNewRows = { employment: workRecord(2), education: eduRecord(2) };
