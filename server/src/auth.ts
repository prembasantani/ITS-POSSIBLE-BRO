import {createHash, timingSafeEqual} from 'node:crypto';
import type {RequestHandler} from 'express';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Single-user auth: the app sends `Authorization: Bearer <APP_TOKEN>`. */
export function requireToken(appToken: string): RequestHandler {
  const expected = digest(appToken);
  return (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    // Hashing first gives equal-length buffers, so the comparison is constant time.
    if (!token || !timingSafeEqual(digest(token), expected)) {
      res.status(401).json({error: 'unauthorized'});
      return;
    }
    next();
  };
}
