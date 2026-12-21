// Every kind of import the loader must still let through: Node built-ins (with and without node:), a
// relative file, an @/ alias, and a type-only import of a package (Node strips it, so it is never resolved).
import { posix } from 'node:path';
import { sep } from 'path';
import type { Href } from 'expo-router';
import { TITLE } from './title';
import { ROUTE } from '@/sample/route';

const href: Href = ROUTE;
export const screenList = [{ group: posix.basename('/a/Entry'), title: `${TITLE}${sep.length}`, href, path: ROUTE }];
