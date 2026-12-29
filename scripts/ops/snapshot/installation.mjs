// A single standard SET Compose installation. Do not expand .env or print
// container configuration. Docker queries here request only individual fields.
import { readFileSync, realpathSync } from 'node:fs';
import { docker, input, pipe, collect, sink, measure } from './process.mjs';

const psql = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'set', '-d', 'set'];
const mountName = (path) => '{{range .Mounts}}{{if eq .Destination "' + path + '"}}{{.Name}}{{end}}{{end}}';
const helper = readFileSync(new URL('volume.mjs', import.meta.url), 'utf8');

function containers(project, service, includeStopped = false) {
  return docker(
    'ps',
    ...(includeStopped ? ['-a'] : []),
    '--filter',
    'label=com.docker.compose.project=' + project,
    '--filter',
    'label=com.docker.compose.service=' + service,
    '--format',
    '{{.ID}}',
  );
}

function instance(project, service, path, logical) {
  const id = containers(project, service, true);
  if (!/^[0-9a-f]{12}$/.test(id))
    throw Error('Expected exactly one ' + service + ' container in this project.');
  const inspect = (format) => docker('inspect', '--type', 'container', '-f', format, id);
  const root = inspect('{{index .Config.Labels "com.docker.compose.project.working_dir"}}');
  if (realpathSync(root) !== realpathSync('.')) throw Error('Run from the selected installation directory.');
  const volume = inspect(mountName(path));
  const label = (k) => '{{index .Labels "com.docker.compose.' + k + '"}}';
  const labels = label('project') + ' ' + label('volume') + ' {{.Driver}} {{len .Options}}';
  if (
    volume !== project + '_' + logical ||
    docker('volume', 'inspect', '-f', labels, volume) !== project + ' ' + logical + ' local 0'
  ) {
    throw Error('Expected the standard local Compose volume for ' + service + '.');
  }
  const image = inspect('{{.Image}}');
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Missing container image.');
  return { id, inspect, volume, image };
}

export function installation(project) {
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(project)) throw Error('Invalid Compose project name.');
  const db = instance(project, 'db', '/var/lib/postgresql/data', 'db_data');
  const server = instance(project, 'server', '/app/data', 'server_data');
  const sql = (text) => docker('exec', db.id, ...psql, '-c', text);
  const query = ['docker', 'exec', '-i', db.id, ...psql];
  const images = { server: server.image, db: db.image };
  const runner = (tool, write = false) => [
    'docker',
    'run',
    '--rm',
    '--pull',
    'never',
    '--network',
    'none',
    '--read-only',
    '-i',
    '--security-opt',
    'no-new-privileges',
    '-v',
    server.volume + ':/app/data' + (write ? '' : ':ro'),
    '--entrypoint',
    tool,
    server.image,
  ];
  const clients = `SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
    AND backend_type='client backend' AND pid<>pg_backend_pid()`;

  function stopped(restoring = false) {
    const state = server.inspect('{{.State.Status}} {{.State.StartedAt}} {{.State.FinishedAt}}');
    if (restoring ? !state.startsWith('created ') : !state.startsWith('exited ')) {
      throw Error(
        restoring
          ? 'Use a new project with a server that has never run.'
          : 'Stop server, research and other writers before taking a snapshot. Keep db running.',
      );
    }
    if (
      containers(project, 'research') ||
      containers(project, 'channels') ||
      docker('ps', '--filter', 'volume=' + server.volume, '--format', '{{.ID}}') ||
      docker('ps', '--filter', 'volume=' + db.volume, '--format', '{{.ID}}') !== db.id ||
      sql(clients) !== '0'
    )
      throw Error('Disconnect other database clients and stop all writers first.');
    return state + ' ' + db.inspect('{{.State.StartedAt}}');
  }

  // The release candidate stores all files on disk, before migration 111.
  // Accept only complete layouts. A missing column on a bucket installation
  // must never be mistaken for proof that its objects are local.
  function localFilesOnly() {
    const layout = sql(`SELECT count(*),
      EXISTS (SELECT 1 FROM _migrations WHERE name='111_attachment_storage.sql')
      FROM pg_attribute WHERE attrelid='public.files'::regclass AND NOT attisdropped
        AND attname IN ('object_store','pending_until','sha256')`);
    if (layout === '3|t') return false;
    if (layout === '0|f') return true;
    throw Error('Check the file storage migration and columns before backing up.');
  }

  async function volume(empty = false) {
    const output = collect();
    const references = !empty && localFilesOnly()
      ? 'SELECT jsonb_build_array(path,size_bytes,NULL) FROM files'
      : `SELECT jsonb_build_array(path,size_bytes,sha256) FROM files
         WHERE pending_until IS NULL OR pending_until='infinity'`;
    await pipe(
      empty ? input('') : [...query, '-c', references],
      [...runner('node'), '--input-type=module', '-e', helper],
      output.output,
    );
    return output.json();
  }
  async function inventory() {
    // Hash every public table including histories, ACLs and event receipts.
    // Sorting hashes makes this independent of heap order or the dump plan.
    const fingerprint = measure();
    await pipe(
      input(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL timezone='UTC';
SELECT format($q$SELECT %L; SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS h FROM public.%I t ORDER BY h;$q$,
  tablename,tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\\gexec
SELECT sequencename,last_value FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename;
COMMIT;
`),
      query,
      fingerprint.stream,
      sink(),
    );
    const { sha256 } = fingerprint.finish();
    return { migration: sql('SELECT max(name) FROM _migrations'), sha256, data: await volume() };
  }

  async function checkEmpty() {
    stopped(true);
    const schema = sql("SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace");
    const empty = await volume(true);
    if (
      schema !== '0' ||
      empty.count ||
      empty.digest !== 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    ) {
      throw Error('The target must have empty database and server volumes. Use a fresh project.');
    }
  }

  function status() {
    const initialized = sql("SELECT to_regclass('public._migrations') IS NOT NULL") === 't';
    const capacity = docker(...runner('df').slice(1), '-Pk', '/app/data')
      .split('\n')
      .at(-1)
      .split(/\s+/);
    return {
      project,
      server: server.inspect('{{.State.Status}}'),
      images,
      database: {
        volume: db.volume,
        path: '/var/lib/postgresql/data',
        bytes: Number(sql('SELECT pg_database_size(current_database())')),
      },
      data: { volume: server.volume, path: '/app/data', availableBytes: Number(capacity.at(-3)) * 1024 },
      migration: initialized ? sql('SELECT max(name) FROM _migrations') : null,
      bucketFiles: initialized && !localFilesOnly() ? Number(sql('SELECT count(*) FROM files WHERE object_store IS NOT NULL')) : 0,
    };
  }

  return {
    status,
    images,
    stopped,
    checkEmpty,
    inventory,
    dump: [
      'docker',
      'exec',
      db.id,
      'pg_dump',
      '-U',
      'set',
      '-d',
      'set',
      '-Fc',
      '--no-owner',
      '--no-privileges',
    ],
    load: [
      'docker',
      'exec',
      '-i',
      db.id,
      'pg_restore',
      '-U',
      'set',
      '-d',
      'set',
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--single-transaction',
    ],
    archive: [...runner('tar'), '-czf', '-', '-C', '/app/data', '.'],
    extract: [...runner('tar', true), '-xzf', '-', '-C', '/app/data'],
  };
}
