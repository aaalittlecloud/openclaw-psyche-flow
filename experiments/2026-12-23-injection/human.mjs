import * as protocol from './protocol.mjs';
import { humanReview } from '../review-paired.mjs';
humanReview(import.meta.url, 'reports/injection-2026-12-23', protocol, 'after', 'before');
