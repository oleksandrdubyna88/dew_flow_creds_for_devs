'use strict';
// The assertions of leg (w) of the E1.7 spec: what each leg of a served ODBC `sqlcmd`
// pair must show, as data over the lines the legs print. The legs (`psLegs.cjs`) build every launch through the REAL `buildDbQueryLaunch` under the verdict of the REAL client check
// (`dbCandidates.cjs`); `dbAssert.cjs` reads what they printed and judges it against the expectations below.
//
// An expectation is `{ id, leg, match, mode, min, after, na, noStop }`:
//   id     the abstract name of the leg, as a job's list of §S7.7 holds it (it names no client);
//   leg    the id the printed `record (<leg>)` line carries (it may hold the client's name in this harness);
//   match  what the text of a record of that leg must say; `mode` is `any` (some record says it: the default, since a leg id is shared by lines of several cases) or `all` (every record says it);
//   min    how many records of the leg there must be (default 1);
//   after  the id of the expectation that is the POSITIVE CONTROL of this one: while that is not shown, this one is not judged (R4: `not shown`);
//   u      (derived) the UNMEASURED lines of a group that explain a leg with no record;
//   na     the id of a record that says the leg is not this client's road (a plugin the parent's list does not name for MariaDB's client): the expectation is then not applicable;
//   noStop a `STOP (<leg>)` line of the same leg is a failure;
//   pending while no line of the leg is printed, it is `not shown` with these words (a decision of the spec says its control is not shown yet); a rig that shows it prints its record.
// A leg whose control printed `UNMEASURED` is `not shown`, and one that printed nothing is `not run`. The words each `match` looks for are fixed words of the legs: a leg that stops saying them
// turns its pair's assertions into `FAIL`, never into a pass.

const SHOWN = /./;

/** Leg (w), the ODBC `sqlcmd` client named `name`: PS1-0 (the control), PS1-1, PE1-7, PS1-9 and PS1-4 (each with its control). */
function sqlcmdRules(name) {
  return [
    { id: 'PS1-0', leg: `PS1-0-${name}`, match: SHOWN },
    { id: 'PS1-1', leg: `PS1-1-${name}`, match: SHOWN, after: 'PS1-0', noStop: true },
    { id: 'PE1-7', leg: `PE1-7-${name}`, match: /logged in, auth_scheme SQL; a wrong password refused/, noStop: true },
    { id: 'PS1-9-control', leg: `PS1-9-control-${name}`, match: /SUBSTITUTED/ },
    { id: 'PS1-9', leg: `PS1-9-${name}`, match: /LITERAL/, after: 'PS1-9-control', noStop: true },
    { id: 'PS1-4-control', leg: `PS1-4-control-${name}`, match: SHOWN },
    { id: 'PS1-4', leg: `PS1-4-${name}`, match: SHOWN, after: 'PS1-4-control', noStop: true },
  ];
}

/** The `UNMEASURED` lines that explain a leg that printed no record: a probe leg that could not start its rig prints one line for the whole group (`UNMEASURED PE1 psql: no server`). */
const UNMEASURED_OF = [[/^PE1/, /^PE1/], [/^PS1/, /^PS1/]];
const withUnmeasured = (rules) => rules.map((rule) => ({ ...rule, u: UNMEASURED_OF.find(([id]) => id.test(rule.id))?.[1] }));

/**
 * The expectations of the ODBC `sqlcmd` client of a system (`name` is what the harness named it). Only that client is asserted; any other family or
 * vendor is an error, so a build with no legs written can be neither served nor listed (fail-closed).
 */
function rulesFor(family, vendor, name) {
  if (family !== 'sqlcmd' || vendor !== 'odbc-sqlcmd') {
    throw new Error(`no legs are written for ${family} ${vendor}: only the ODBC sqlcmd is asserted`);
  }
  return withUnmeasured(sqlcmdRules(name));
}

/** The ids of the legs a build of this vendor must run (§S7.7: a job's list names them): what `rulesFor` holds, with no client's name in it. */
const legsOf = (family, vendor) => rulesFor(family, vendor, vendor).map((rule) => rule.id);

module.exports = { rulesFor, legsOf };
