// The preview and Discover must match the same open records. Profile fields
// stay on this device. ?suggested=1 signals a *mode*, never a public profile.
export type PreferenceChoices = {
  types: string[];
  discipline?: string;
  level?: string;
  state_of_origin?: string;
  citizenship: string[];
};
type SuggestionRecord = {
  type: string;
  disciplines: readonly string[];
  levels: readonly string[];
  eligible_states: readonly string[];
  eligible_nationalities: readonly string[];
};

export function readLocalObject(key: string): Record<string, unknown> {
  const value = JSON.parse(localStorage.getItem(key) ?? '{}');
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function readSuggestions(): PreferenceChoices {
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  const field = (v: unknown) => typeof v === 'string' ? v : undefined;
  try {
    const profile = readLocalObject('gb.profile');
    const discovery = readLocalObject('gb.discovery');
    return {
      types: strings(discovery.types),
      discipline: field(discovery.discipline),
      level: field(profile.level),
      state_of_origin: field(profile.state_of_origin),
      citizenship: strings(profile.citizenship),
    };
  } catch {
    return { types: [], citizenship: [] };
  }
}

export function matchesSuggestion(doc: SuggestionRecord, selected: PreferenceChoices): boolean {
  return (!selected.types.length || selected.types.includes(doc.type)) &&
    (!selected.discipline || !doc.disciplines.length || doc.disciplines.includes('general') || doc.disciplines.includes(selected.discipline)) &&
    (!selected.level || !doc.levels.length || doc.levels.includes('any') || doc.levels.includes(selected.level)) &&
    (!selected.state_of_origin || !doc.eligible_states.length || doc.eligible_states.includes(selected.state_of_origin)) &&
    (!selected.citizenship.length || !doc.eligible_nationalities.length || selected.citizenship.some(code => doc.eligible_nationalities.includes(code)));
}
