/**
 * The plain-text block for an entity — the details view, the tooltip, `Copy All`.
 *
 * <p>Lifted out of `dialogs.ts` so it can be tested: it takes only data, and the one
 * thing it needed from a `vscode`-importing file (`buildSshCommand`) moved to
 * `sshCommand.ts` for the same reason.</p>
 */

import { type CloudEngine, CLOUD_NAMES, cloudEngineOf } from './cloudStore';
import { cloudParts, partLabelsOf } from './cloudView';
import { dbEngineOf } from './dbEngine';
import { defaultDbPort, parseDbConnectionString } from './dbConnString';
import { sshLineFor } from './sshCommand';
import { CopiedLine, commandBlockOf } from './entityCommandRows';
import { resolveScriptEnv } from './scriptRender';
import { EntityMetadata } from './types';
import { EntityFields } from './entityFields';

/** An entry of a cloud storage, line by line. */
function cloudLines(engine: CloudEngine, stored: string | undefined, details: EntityMetadata): string[] {
  const parts = stored === undefined ? {} : cloudParts(engine, stored, details.cloudScope);
  const labels = partLabelsOf(details);
  const shown = (['host', 'database', 'user'] as const).flatMap((part) => (parts[part] ? [`${labels[part]}: ${parts[part]}`] : []));
  return [`Type: ${CLOUD_NAMES[engine]}`, ...(stored ? [`Connection string: ${stored}`] : []), ...shown];
}

// eslint-disable-next-line complexity, max-lines-per-function
export function formatEntityBlock(
  details: EntityMetadata,
  password: string | undefined,
  dbConnection?: string,
  notes?: string,
  fields?: EntityFields,
  sshCopy?: CopiedLine,
): string {
  const lines = [`Name: ${details.name}`];
  const cloud = details.isDb ? cloudEngineOf(details) : undefined;
  if (fields?.login !== undefined) {
    lines.push(`Login: ${fields.login}`);
  }
  if (fields?.url !== undefined) {
    lines.push(`URL: ${fields.url}`);
  }

  // A command entry has none of the other flags, and describeCommand already renders
  // exactly what this block wants — the line, what it is for, and what each argument
  // means. It was written for the tooltip and simply was not reached from here, which
  // is why the details view showed a name and nothing else.
  // An entry set to run over SSH (E1.S1) has no local line to copy: the block says why instead, because this
  // is the one road every Copy All takes (the viewer, for the entry and for a revision).
  if (details.isTerminal) {
    if (sshCopy === undefined) {
      throw new Error('formatEntityBlock: a Terminal entry needs its copied line (copiedLineOf), read with storage');
    }
    const described = commandBlockOf(details, sshCopy);
    if (described.length > 0) {
      lines.push('', described);
    }
  } else if (details.isScript) {
    lines.push(`Language: ${details.scriptLanguage ?? 'bash'}`);
    if (details.script !== undefined && details.script.length > 0) {
      lines.push('', resolveScriptEnv(details.script, details.scriptVars, details.scriptLanguage ?? 'other').body);
      const annotated = (details.scriptVars ?? []).filter((v) => v.note !== undefined);
      if (annotated.length > 0) {
        lines.push('');
        for (const v of annotated) {
          lines.push('${' + v.name + '}  — ' + v.note + (v.disabled === true ? '  (off)' : ''));
        }
      }
    }
  } else if (cloud !== undefined) {
    lines.push(...cloudLines(cloud, dbConnection, details));
  } else if (details.isDb) {
    const engine = dbEngineOf(details);
    lines.push(`DB type: ${engine ?? 'unknown'}`);
    if (dbConnection !== undefined && dbConnection.length > 0) {
      lines.push(`Connection string: ${dbConnection}`);
      const p = parseDbConnectionString(dbConnection);
      const port =
        p.port ?? (engine !== undefined ? defaultDbPort(engine, dbConnection) : undefined);
      if (p.host) {
        lines.push(`Host: ${p.host}`);
      }
      if (port) {
        lines.push(`Port: ${port}`);
      }
      if (p.database) {
        lines.push(`Database: ${p.database}`);
      }
      if (p.user) {
        lines.push(`User: ${p.user}`);
      }
      if (p.password) {
        lines.push(`Password: ${p.password}`);
      }
    }
  } else {
    if (details.isVpn) {
      lines.push(`VPN type: ${details.vpnType ?? 'unknown'}`);
      if (details.vpnConfigFileName) {
        lines.push(`VPN config file: ${details.vpnConfigFileName}`);
      }
    }
    if (details.host) {
      lines.push(`Host: ${details.host}`);
    }
    if (details.user) {
      lines.push(`User: ${details.user}`);
    }
    if (details.port !== undefined) {
      lines.push(`Port: ${details.port}`);
    }
    if (password !== undefined) {
      lines.push(`Password: ${password}`);
    }
    const ssh = sshLineFor(details);
    if (ssh !== undefined) {
      lines.push(`SSH: ${ssh}`);
    }
    if (details.publicKey) {
      lines.push(`Public key: ${details.publicKey}`);
    }
    if (details.sshKeyPath) {
      lines.push(`Key path: ${details.sshKeyPath}`);
    }
  }

  const noteText = notes ?? details.notes;
  if (noteText) {
    lines.push(`Notes: ${noteText}`);
  }
  return lines.join('\n');
}
