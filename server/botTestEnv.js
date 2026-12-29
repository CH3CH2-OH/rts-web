import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-bot-test-'));
process.env.RTS_DATA_DIR = dataDir;
