// Starts the real MCP server over stdio and checks what an unattended run is offered.
import { ROOT } from './env.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { TOOL_ROOT } from '../src/config.ts';

async function connect(args: string[], extraEnv: Record<string, string> = {}) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'RELAY_WAKE' && k !== 'RELAY_WAKE_EVENTS') env[k] = v;
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(TOOL_ROOT, 'src', 'mcp.ts'), ...args], env: { ...env, ...extraEnv } });
  const client = new Client({ name: 'relay-test', version: '0' });
  await client.connect(transport);
  return client;
}

const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0]?.text ?? '');

const WAKE = ['calendar_book', 'calendar_cancel', 'calendar_free', 'calendar_move', 'calendar_witness', 'do_not_contact', 'event_done', 'events_pending', 'note_for_founder', 'prospect_lookup', 'reply_send', 'thread_read'];

test('with --wake on the command line alone, the server offers the eleven wake tools and refuses other events', async () => {
  const client = await connect(['--wake', 'e-00000001']); // no RELAY_WAKE in the environment
  try {
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map((t) => t.name).sort(), WAKE);
    // The calendar tools take an event id and a time: never a name or an address.
    for (const name of ['calendar_book', 'calendar_move']) assert.deepEqual(Object.keys((tools.find((t) => t.name === name)?.inputSchema as { properties: object }).properties).sort(), ['event', 'start']);
    for (const name of ['calendar_cancel', 'calendar_witness']) assert.deepEqual(Object.keys((tools.find((t) => t.name === name)?.inputSchema as { properties: object }).properties), ['event']);
    assert.match(text(await client.callTool({ name: 'calendar_book', arguments: { event: 'e-00000002', start: '2027-01-05 16:00' } })), /not one of the events/);
    assert.match(text(await client.callTool({ name: 'calendar_cancel', arguments: { event: 'e-00000002' } })), /not one of the events/);
    const lookup = tools.find((t) => t.name === 'prospect_lookup');
    assert.deepEqual(Object.keys((lookup?.inputSchema as { properties: object }).properties), ['event']);
    assert.match(text(await client.callTool({ name: 'event_done', arguments: { event: 'e-00000002', note: 'not mine' } })), /not one of the events this run was started for/);
    assert.match(text(await client.callTool({ name: 'thread_read', arguments: { event: 'e-00000002' } })), /not one of the events/);
  } finally {
    await client.close();
  }
});

test('the wake environment alone gives the same eleven tools', async () => {
  const client = await connect([], { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: 'e-00000001' });
  try {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), WAKE);
  } finally {
    await client.close();
  }
});

test('outside a wake the full tool set is offered', async () => {
  const client = await connect([]);
  try {
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const name of ['relay_status', 'email_send', 'queue_plan', 'queue_start', 'events_list', 'calendar_bookings']) assert.ok(names.includes(name), name);
    assert.match(text(await client.callTool({ name: 'relay_status', arguments: {} })), /"mode":"watch"/);
    assert.ok(ROOT.length > 0);
  } finally {
    await client.close();
  }
});
