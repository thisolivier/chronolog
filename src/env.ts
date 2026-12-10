import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * The server's runtime environment variables (SvelteKit 3, read through `$app/env/private`).
 * All private and dynamic: read from the process environment when the server starts, never
 * inlined into a build. Each accepts a missing value here; `$lib/server/env.ts` decides what is
 * required (secrets at runtime, the device key hash in production) and fails fast with a message.
 */
const optionalString = (input: string | undefined): string | undefined => input;

export const variables = defineEnvVars({
	BETTER_AUTH_SECRET: { schema: optionalString, description: 'Session signing secret (required at runtime)' },
	ENCRYPTION_KEY: { schema: optionalString, description: 'Base64, 32 bytes: AES-256-GCM key for encryption at rest (required at runtime)' },
	DEVICE_ACCESS_KEY_HASH: { schema: optionalString, description: 'scrypt hash of the device access key (required in production)' },
	BETTER_AUTH_URL: { schema: optionalString, description: 'Public base URL (default http://localhost:5173)' },
	ALLOW_REGISTRATION: { schema: optionalString, description: '`true` enables sign-up' },
	TRUSTED_ORIGINS: { schema: optionalString, description: 'Comma-separated extra origins for Better Auth CSRF checks' },
	NODE_ENV: { schema: optionalString, description: '`production` in the Docker image' },
	CHRONOLOG_BUILD_COMMIT: { schema: optionalString, description: 'Git commit baked into the image by scripts/deploy-prod.sh' }
});
