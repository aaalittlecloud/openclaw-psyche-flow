import { writeFile } from 'node:fs/promises';
import { relationshipDemo } from '../website/lab/demo.mjs';

const profiles = ['balanced'];
const rounded = (value) => Number(Number(value ?? 0).toFixed(6));

function sample(profile, repair) {
  const frames = relationshipDemo(profile, repair).frames;
  // relationshipDemo alternates 23:00 and 07:00. Keep one 23:00
  // observation per day so the comparison uses identical elapsed time.
  return frames.filter((_, index) => index % 2 === 0).map((frame, day) => {
    const relation = frame.expected.output.relation ?? {};
    return {
      day,
      trust: rounded(relation.trust),
      closeness: rounded(relation.closeness),
      strain: rounded(relation.strain),
    };
  });
}

const conditions = {};
for (const profile of profiles) {
  const repaired = sample(profile, true);
  const routine = sample(profile, false);
  const lastRepair = repaired.at(-1);
  const lastRoutine = routine.at(-1);
  conditions[profile] = {
    protocol: 'same partner, breach, apology, restitution and final conflict; only days 12–16 differ',
    repaired,
    routine,
    endpointDelta: {
      trust: rounded(lastRepair.trust - lastRoutine.trust),
      closeness: rounded(lastRepair.closeness - lastRoutine.closeness),
      strain: rounded(lastRepair.strain - lastRoutine.strain),
    },
  };
}

const output = {
  schema: 1,
  generatedBy: 'scripts/reproduce-study.mjs',
  source: 'website/lab/demo.mjs relationshipDemo',
  profiles,
  conditions,
};
await writeFile(new URL('../website/lab/simulation-results.json', import.meta.url), JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({ schema: output.schema, profiles, endpoints: Object.fromEntries(profiles.map((profile) => [profile, conditions[profile].endpointDelta])) }, null, 2));


