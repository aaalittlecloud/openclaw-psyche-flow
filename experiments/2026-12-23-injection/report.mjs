import { analyze, readStudy } from './analysis.mjs';

const { run, rows } = readStudy();
const report = analyze(rows);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report,null,2));
} else {
  console.log(run.requests,'requests,',rows.length,'verified observations',report.tokens);
  for (const label of ['main','calibration']) {
    const {units,group,...summary} = report[label];
    console.log(label,summary);
    console.table(group);
  }
  console.table(report.sizes);
  console.log('Decision',report.decision);
}
