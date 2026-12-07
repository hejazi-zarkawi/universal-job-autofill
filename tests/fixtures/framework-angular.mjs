import "@angular/compiler";
import "zone.js";
import { Component } from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule } from "@angular/forms";
import { bootstrapApplication } from "@angular/platform-browser";

class ApplicationForm {
  form = new FormGroup({
    firstName: new FormControl("", { nonNullable: true }),
    email: new FormControl("", { nonNullable: true, updateOn: "blur" }),
    state: new FormControl("", { nonNullable: true }),
    summary: new FormControl("", { nonNullable: true }),
    relocate: new FormControl(false, { nonNullable: true }),
  });
  submissions = 0;

  submit(event) {
    event.preventDefault();
    this.submissions++;
  }
}

Component({
  selector: "test-application",
  standalone: true,
  imports: [ReactiveFormsModule],
  template: '<main data-testid="application"><form class="ashby-application-form" [formGroup]="form" (ngSubmit)="submit($event)">' +
    '<h1>Apply to this role</h1>' +
    '<label>First name <input autocomplete="given-name" formControlName="firstName"></label>' +
    '<label>Email address <input type="email" formControlName="email"></label>' +
    '<label>State or province <select formControlName="state"><option value="">Choose a state</option>' +
    '<option value="MH">Maharashtra</option><option value="UP">Uttar Pradesh</option></select></label>' +
    '<label>Professional summary <textarea formControlName="summary"></textarea></label>' +
    '<label>Are you willing to relocate? <input type="checkbox" formControlName="relocate"></label>' +
    '<button type="submit">Submit application</button></form></main>',
})(ApplicationForm);

void bootstrapApplication(ApplicationForm).then((application) => {
  const form = application.components[0].instance;
  window.frameworkState = () => ({
    model: form.form.getRawValue(),
    touched: form.form.controls.email.touched,
    submissions: form.submissions,
  });
});
