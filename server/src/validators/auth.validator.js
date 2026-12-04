import { z } from 'zod';

export const googleSignInSchema = {
  body: z.object({
    // A Google ID token is a JWT — three base64url segments.
    credential: z
      .string()
      .max(4096)
      .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/, 'Google sign-in failed. Please try again.'),
  }),
};
