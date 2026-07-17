#!/usr/bin/env node
import { main } from "../dist/cli.js";

main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(`fatal: ${error?.stack ?? error}\n`);
    process.exit(2);
  });
