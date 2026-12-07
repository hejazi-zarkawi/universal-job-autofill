import { PROFILE_SCHEMA_VERSION, validateProfileState } from "./schema.mjs";

/** Apply the existing Workday popup's comma/newline splitting and case-insensitive deduplication. */
export function parseSkillList(value) {
  const distinct = new Map();
  for (const line of value.split(/[\r\n,]+/)) {
    const label = line.trim();
    const key = label.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    if (key && !distinct.has(key)) distinct.set(key, label);
  }
  return [...distinct.values()];
}

/** Convert workdaySkillProfiles without writing storage or changing the source. */
export function migrateLegacySkills(legacy, { defaultSkills = [] } = {}) {
  const source = legacy ?? {
    activeId: "default",
    profiles: [{ id: "default", name: "My skills", skills: defaultSkills.join("\n") }],
  };
  if (!Array.isArray(source.profiles) || source.profiles.length === 0) {
    throw new TypeError("Legacy skills must contain at least one profile.");
  }
  const profiles = source.profiles.map((profile) => {
    if (typeof profile?.skills !== "string") {
      throw new TypeError("Legacy profile skills must be text.");
    }
    return {
      id: profile.id,
      name: profile.name,
      skills: parseSkillList(profile.skills).map((label, index) => ({
        id: "legacy-skill-" + (index + 1),
        label,
      })),
    };
  });
  return validateProfileState({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    activeProfileId: profiles.some(({ id }) => id === source.activeId) ? source.activeId : profiles[0].id,
    profiles,
  });
}
