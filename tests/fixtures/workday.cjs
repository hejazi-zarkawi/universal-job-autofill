const { resolve } = require('node:path');
const { chromium } = require('playwright');

const extensionDir = resolve(__dirname, '../../extension');
const userscriptPath = resolve(__dirname, '../../Workday-Skills-Autofill.user.js');
const workdayUrl = 'https://fixtures.wd1.myworkdayjobs.com/en-US/Careers/job/example/apply/autofillWithResume';
const defaultSkills = [
  'Java', 'Spring Boot', 'Spring Cloud', 'Spring Security', 'Spring Data JPA',
  'Hibernate', 'Microservices', 'REST APIs', 'PostgreSQL', 'MongoDB', 'Redis',
  'Apache Kafka', 'Docker', 'Kubernetes', 'React.js', 'Node.js', 'JavaScript',
  'Git', 'System Design',
];

function launchBrowser() {
  return chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
}

function setupApplication({ catalog, ambiguous, unconfirmed, holdQueries }) {
  const input = document.getElementById('search');
  const list = document.getElementById('suggestions');
  const selected = document.getElementById('selected');
  const application = window.fixtureApplication = {
    clicks: [],
    selected: [],
    lookups: [],
    submissions: 0,
  };

  document.getElementById('application').addEventListener('submit', (event) => {
    event.preventDefault();
    application.submissions++;
  });

  function addChip(value) {
    const chip = document.createElement('span');
    chip.dataset.automationId = 'selectedItem';
    const label = document.createElement('span');
    label.dataset.automationId = 'selectedItemLabel';
    label.textContent = value;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Remove ' + value);
    button.addEventListener('click', () => {
      application.selected = application.selected.filter((skill) => skill !== value);
      chip.remove();
    });
    chip.append(label, button);
    selected.append(chip);
    application.selected.push(value);
  }

  if (!input) return;
  addChip('Docker');

  // Model a controlled input whose framework tracks assignments to its instance setter.
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  let trackedValue = '';
  Object.defineProperty(input, 'value', {
    get() {
      return nativeValue.get.call(input);
    },
    set(value) {
      trackedValue = value;
      nativeValue.set.call(input, value);
    },
  });

  function renderSuggestions(query) {
    const searchable = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const names = query ? catalog.filter((skill) => searchable(skill).includes(searchable(query))) : [];
    if (ambiguous && query === 'Java') names.push('Java');
    list.hidden = !names.length;
    input.setAttribute('aria-expanded', String(names.length > 0));
    list.replaceChildren();
    for (const name of names) {
      const row = document.createElement('div');
      row.dataset.automationId = 'promptOption';
      row.setAttribute('role', 'option');
      const label = document.createElement('span');
      label.dataset.automationId = 'promptOptionLabel';
      label.textContent = name;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.automationId = 'promptOptionButton';
      button.append(label);
      row.append(button);
      row.addEventListener('click', () => {
        application.clicks.push(name);
        if (unconfirmed) return;
        setTimeout(() => {
          addChip(name);
          input.value = '';
          renderSuggestions('');
        }, 25);
      });
      list.append(row);
    }
  }

  let timer;
  input.addEventListener('input', () => {
    const query = input.value;
    if (query === trackedValue) return;
    trackedValue = query;
    clearTimeout(timer);
    if (query) application.lookups.push(query);
    if (!holdQueries.includes(query)) {
      timer = setTimeout(() => renderSuggestions(query), 25);
    }
  });
  window.fixtureReleaseQuery = () => {
    if (input.value && holdQueries.includes(input.value)) renderSuggestions(input.value);
  };
}

async function openApplication(page, options = {}) {
  const { portal, ambiguous, duplicateFields, unrelated, unconfirmed, noField, holdQueries = [] } = options;
  const list = '<div id="suggestions" role="listbox" aria-multiselectable="true" hidden></div>';
  const field = [
    portal ? '<section>' : '<section data-automation-id="formField-skills">',
    '<h2 id="skills-caption">Skills</h2>',
    '<div data-automation-id="multiSelectContainer"><div id="selected"></div>',
    '<input data-automation-id="searchBox" id="search" role="combobox" aria-expanded="false" ',
    portal ? 'aria-labelledby="skills-caption">' : 'aria-controls="suggestions">',
    portal ? '' : list,
    '</div></section>',
    portal ? list : '',
  ].join('');
  const markup = [
    '<!doctype html><html lang="en"><title>Workday application fixture</title>',
    '<main><form id="application">',
    '<label for="other">Languages</label><input id="other">',
    noField ? '' : field,
    unrelated ? '<div role="listbox"><div role="option">Java</div></div>' : '',
    duplicateFields ? '<section data-automation-id="formField-skills"><input></section>' : '',
    '<button type="submit">Continue</button></form></main>',
  ].join('');
  const catalog = options.catalog ?? [
    'JavaScript',
    ...defaultSkills.filter((skill) => skill !== 'JavaScript' && skill !== 'React.js'),
    'React',
  ];
  await page.route(workdayUrl, (route) => route.fulfill({ contentType: 'text/html', body: markup }));
  await page.goto(workdayUrl);
  await page.evaluate(setupApplication, { catalog, ambiguous, unconfirmed, holdQueries });
}

module.exports = { defaultSkills, extensionDir, launchBrowser, openApplication, userscriptPath, workdayUrl };
