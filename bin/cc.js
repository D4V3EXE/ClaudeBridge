#!/usr/bin/env node
import { runClient, setupClient } from '../src/client.js';

const args = process.argv.slice(2);
if (args[0] === 'setup') {
  await setupClient(args.slice(1));
} else {
  await runClient(args);
}
