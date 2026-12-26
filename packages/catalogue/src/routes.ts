// A programme may have two active intakes. Labels and deadlines are editable,
// so only the database cycle id can disambiguate the URL permanently.
export function cyclePath(doc: { programme_slug: string; cycle_id: string }): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(doc.programme_slug)) throw new Error('Invalid programme slug');
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(doc.cycle_id)) throw new Error('Invalid cycle id');
  return '/p/' + doc.programme_slug + '/' + doc.cycle_id;
}
