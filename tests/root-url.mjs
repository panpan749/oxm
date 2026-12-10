import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const extensionRoot=process.env.TRAILDESK_TEST_ROOT?pathToFileURL(path.resolve(process.env.TRAILDESK_TEST_ROOT)+path.sep):new URL('../',import.meta.url);
