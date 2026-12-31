import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { Text } from '../components/ui/text';

import { DatabaseProvider, useDatabase } from './DatabaseProvider';
import { createDatabase } from './db/database';
import { createNodeEngine } from './db/testing/node-engine';
import type { Database, Engine, Row, SqlValue } from './db/types';
import { useQuery } from './use-query';

type Deferred = { promise: Promise<void>; release: () => void };

function deferred(): Deferred {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

// A real database whose `all` calls are counted and can be held back.
function setup() {
  const node = createNodeEngine();
  const state = { allCalls: 0, gates: [] as Deferred[], listeners: 0 };
  const engine: Engine = {
    run: (sql, params) => node.run(sql, params),
    all: async (sql, params) => {
      const gate = state.gates.shift();
      state.allCalls += 1;
      if (gate) await gate.promise;
      return node.all(sql, params);
    },
    close: () => node.close(),
  };
  const inner = createDatabase(engine);
  const database: Database = {
    ...inner,
    onChange(listener) {
      state.listeners += 1;
      const off = inner.onChange(listener);
      return () => {
        state.listeners -= 1;
        off();
      };
    },
  };
  return { database, state };
}

function Rows(props: { sql: string; params?: readonly SqlValue[]; tables: readonly string[] }) {
  const { rows, error } = useQuery<{ name: string }>(props.sql, props.params ?? [], props.tables);
  if (error) return <Text>{`error: ${error.message}`}</Text>;
  if (!rows) return <Text>loading</Text>;
  return <Text>{rows.map((r) => r.name).join(',') || 'empty'}</Text>;
}

async function seed(database: Database) {
  await database.run('CREATE TABLE pub (id INTEGER, name TEXT)');
  await database.run('CREATE TABLE other (id INTEGER)');
  await database.run("INSERT INTO pub VALUES (1, 'Ale')");
}

function wrap(database: Database, ui: React.ReactElement) {
  return <DatabaseProvider database={database}>{ui}</DatabaseProvider>;
}

test('shows the rows', async () => {
  const { database } = setup();
  await seed(database);
  await render(wrap(database, <Rows sql="SELECT name FROM pub" tables={['pub']} />));
  expect(await screen.findByText('Ale')).toBeTruthy();
});

test('runs again after a write to a listed table', async () => {
  const { database } = setup();
  await seed(database);
  await render(wrap(database, <Rows sql="SELECT name FROM pub ORDER BY id" tables={['Pub']} />));
  expect(await screen.findByText('Ale')).toBeTruthy();
  await act(async () => {
    await database.run("INSERT INTO PUB VALUES (2, 'Bock')");
  });
  expect(await screen.findByText('Ale,Bock')).toBeTruthy();
});

test('does not run again after a write to another table', async () => {
  const { database, state } = setup();
  await seed(database);
  await render(wrap(database, <Rows sql="SELECT name FROM pub" tables={['pub']} />));
  await screen.findByText('Ale');
  const before = state.allCalls;
  await act(async () => {
    await database.run('INSERT INTO other VALUES (1)');
  });
  expect(state.allCalls).toBe(before);
});

test('runs again when the params change', async () => {
  const { database } = setup();
  await seed(database);
  await database.run("INSERT INTO pub VALUES (2, 'Bock')");
  const sql = 'SELECT name FROM pub WHERE id = ?';
  const view = await render(wrap(database, <Rows sql={sql} params={[1]} tables={['pub']} />));
  expect(await screen.findByText('Ale')).toBeTruthy();
  await view.rerender(wrap(database, <Rows sql={sql} params={[2]} tables={['pub']} />));
  expect(await screen.findByText('Bock')).toBeTruthy();
});

test('an equal inline array does not run the query again', async () => {
  const { database, state } = setup();
  await seed(database);
  const sql = 'SELECT name FROM pub WHERE id = ?';
  const view = await render(wrap(database, <Rows sql={sql} params={[1]} tables={['pub']} />));
  await screen.findByText('Ale');
  const before = state.allCalls;
  await view.rerender(wrap(database, <Rows sql={sql} params={[1]} tables={['pub']} />));
  expect(state.allCalls).toBe(before);
});

test('gives the error when the query fails', async () => {
  const { database } = setup();
  await render(wrap(database, <Rows sql="SELECT name FROM missing" tables={['missing']} />));
  expect(await screen.findByText(/^error: /)).toBeTruthy();
});

test('stops listening and sets no state after unmount', async () => {
  const { database, state } = setup();
  await seed(database);
  const gate = deferred();
  state.gates.push(gate);
  // Count the state setters called once the component is gone.
  const original = React.useState;
  let unmounted = false;
  let setsAfterUnmount = 0;
  const spy = jest.spyOn(React, 'useState').mockImplementation(((initial: unknown) => {
    const [value, set] = original(initial as never) as [unknown, (v: unknown) => void];
    return [
      value,
      (v: unknown) => {
        if (unmounted) setsAfterUnmount += 1;
        set(v);
      },
    ];
  }) as typeof React.useState);
  const view = await render(wrap(database, <Rows sql="SELECT name FROM pub" tables={['pub']} />));
  expect(state.listeners).toBe(1);
  await view.unmount();
  unmounted = true;
  expect(state.listeners).toBe(0);
  await act(async () => {
    gate.release();
    await database.all('SELECT 1');
  });
  spy.mockRestore();
  expect(setsAfterUnmount).toBe(0);
});

test('a slow older query does not overwrite a newer answer', async () => {
  const resolvers: ((rows: Row[]) => void)[] = [];
  let fire!: (tables: ReadonlySet<string>) => void;
  const database = {
    all: () => new Promise<Row[]>((resolve) => resolvers.push(resolve)),
    onChange: (listener: (tables: ReadonlySet<string>) => void) => {
      fire = listener;
      return () => {};
    },
  } as unknown as Database;
  await render(wrap(database, <Rows sql="SELECT name FROM pub" tables={['pub']} />));
  await act(async () => {
    fire(new Set(['pub']));
    fire(new Set(['pub']));
  });
  expect(resolvers).toHaveLength(3);
  await act(async () => resolvers[2]!([{ name: 'New' }]));
  await act(async () => {
    resolvers[1]!([{ name: 'Old' }]);
    resolvers[0]!([{ name: 'Older' }]);
  });
  expect(screen.getByText('New')).toBeTruthy();
  expect(screen.queryByText('Old')).toBeNull();
  expect(screen.queryByText('Older')).toBeNull();
});

test('has no rows for new params until their answer arrives', async () => {
  const { database, state } = setup();
  await seed(database);
  await database.run("INSERT INTO pub VALUES (2, 'Bock')");
  const sql = 'SELECT name FROM pub WHERE id = ?';
  const view = await render(wrap(database, <Rows sql={sql} params={[1]} tables={['pub']} />));
  await screen.findByText('Ale');
  const gate = deferred();
  state.gates.push(gate);
  await view.rerender(wrap(database, <Rows sql={sql} params={[2]} tables={['pub']} />));
  expect(screen.getByText('loading')).toBeTruthy();
  expect(screen.queryByText('Ale')).toBeNull();
  await act(async () => gate.release());
  expect(await screen.findByText('Bock')).toBeTruthy();
});

test('has no rows for another source until its answer arrives', async () => {
  const { database, state } = setup();
  await seed(database);
  const rows = <Rows sql="SELECT name FROM pub" tables={['pub']} />;
  const view = await render(
    <DatabaseProvider database={database} source="one">
      {rows}
    </DatabaseProvider>,
  );
  await screen.findByText('Ale');
  const gate = deferred();
  state.gates.push(gate);
  await view.rerender(
    <DatabaseProvider database={database} source="two">
      {rows}
    </DatabaseProvider>,
  );
  // The same database object and the same query: only the source says the answer is stale.
  expect(screen.getByText('loading')).toBeTruthy();
  await act(async () => gate.release());
  expect(await screen.findByText('Ale')).toBeTruthy();
});

test('useDatabase throws outside a provider', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  function Probe() {
    useDatabase();
    return null;
  }
  await expect(render(<Probe />)).rejects.toThrow(/DatabaseProvider/);
  errors.mockRestore();
});
