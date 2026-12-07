import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";

function ApplicationForm() {
  const [model, setModel] = useState({ firstName: "", email: "", state: "", summary: "", relocate: false });
  const [touched, setTouched] = useState(false);
  const [submissions, setSubmissions] = useState(0);
  const update = (key, value) => setModel((current) => ({ ...current, [key]: value }));
  const text = (key, label, props = {}) => h("label", null, label,
    h("input", { value: model[key], onChange: (event) => update(key, event.target.value), ...props }));

  return h("main", { id: "grnhse_app" },
    h("form", {
      id: "application_form",
      onSubmit(event) {
        event.preventDefault();
        setSubmissions((count) => count + 1);
      },
    },
    h("h1", null, "Application form"),
    text("firstName", "First name", { autoComplete: "given-name" }),
    text("email", "Email address", { type: "email", onBlur: () => setTouched(true) }),
    h("label", null, "State or province",
      h("select", { value: model.state, onChange: (event) => update("state", event.target.value) },
        h("option", { value: "" }, "Choose a state"),
        h("option", { value: "MH" }, "Maharashtra"),
        h("option", { value: "UP" }, "Uttar Pradesh"))),
    h("label", null, "Professional summary",
      h("textarea", { value: model.summary, onChange: (event) => update("summary", event.target.value) })),
    h("label", null, "Are you willing to relocate?",
      h("input", { type: "checkbox", checked: model.relocate, onChange: (event) => update("relocate", event.target.checked) })),
    h("button", { type: "submit" }, "Submit application")),
    h("output", { id: "framework-state" }, JSON.stringify({ model, touched, submissions })));
}

createRoot(document.querySelector("#react-app")).render(h(ApplicationForm));
