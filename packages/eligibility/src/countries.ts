// Assigned ISO 3166-1 alpha-2 codes. Intl also knows historic and reserved regions,
// so only look up display names for members of this set.
const countryCodes = new Set(`AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS
BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE
EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM
HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC
LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA
NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO
TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/));

export function isCountryCode(value: unknown): value is string {
  return typeof value === 'string' && countryCodes.has(value);
}

// Code-only profiles need no locale data or display-name conversions.
let names: Map<string, string | null> | undefined;
function englishCountryNames() {
  if (names) return names;
  names = new Map();
  if (typeof Intl.DisplayNames !== 'function') {
    names.set('nigeria', 'NG');
    return names;
  }
  const display = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  for (const code of countryCodes) {
    const name = display.of(code)?.toLowerCase();
    if (name) names.set(name, names.has(name) ? null : code);
  }
  return names;
}

/** Profile input accepts an assigned code or an unambiguous English display name. */
export function profileCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  const code = input.toUpperCase();
  if (/^[a-z]{2}$/i.test(input) && isCountryCode(code)) return code;
  return englishCountryNames().get(input.toLowerCase()) ?? null;
}

/** Blank input clears the field. An unresolved entry requires correction before saving. */
export function parseCitizenship(input: string): string[] | null {
  if (!input.trim()) return [];
  const result = new Set<string>();
  for (const part of input.split(',')) {
    const code = profileCountryCode(part);
    if (!code) return null;
    result.add(code);
  }
  return [...result];
}
