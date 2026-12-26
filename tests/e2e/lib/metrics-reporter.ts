import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Workers attach results independently. Only the coordinator writes aggregated reports.
export default class MetricsReporter implements Reporter {
  private slow: Record<string, unknown> = {};
  private touch = new Map<string, string[]>();

  onTestEnd(_test: TestCase, result: TestResult) {
    for (const { name, body } of result.attachments) {
      if (!body) continue;
      if (name === 'slow4g') {
        const { page, timings } = JSON.parse(body.toString());
        this.slow[page] = timings;
      }
      if (name === 'touch') {
        const { key, offenders } = JSON.parse(body.toString());
        this.touch.set(key, [...(this.touch.get(key) ?? []), ...offenders]);
      }
    }
  }

  onEnd() {
    const dir = fileURLToPath(new URL('../artifacts/', import.meta.url));
    mkdirSync(path.join(dir, 'touch'), { recursive: true });
    if (Object.keys(this.slow).length) writeFileSync(path.join(dir, 'slow4g.json'), JSON.stringify(this.slow, null, 2));
    for (const [key, list] of this.touch) writeFileSync(path.join(dir, 'touch', key + '.json'), JSON.stringify(list.sort(), null, 2));
  }
}
