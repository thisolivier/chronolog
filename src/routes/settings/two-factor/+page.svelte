<script lang="ts">
	import { authClient } from '#lib/auth-client.ts';
	import QRCode from 'qrcode';

	let currentPassword = $state('');
	let verificationCode = $state('');
	let disablePassword = $state('');
	let errorMessage = $state('');
	let successMessage = $state('');
	let isLoading = $state(false);

	/** The current step in the 2FA enrollment flow */
	let enrollmentStep = $state<'idle' | 'qr-display' | 'recovery-codes'>('idle');

	/** The TOTP URI returned from the server, used to generate the QR code */
	let totpUri = $state('');

	/** Data URL for the QR code image */
	let qrCodeDataUrl = $state('');

	/** Recovery codes shown after successful enrollment */
	let recoveryCodes = $state<string[]>([]);

	/** Whether the user currently has 2FA enabled */
	let hasTwoFactorEnabled = $state(false);

	const session = authClient.useSession();

	// Check if user has 2FA enabled from session data
	$effect(() => {
		const currentSession = session.get();
		if (currentSession?.data?.user) {
			const userRecord = currentSession.data.user as Record<string, unknown>;
			hasTwoFactorEnabled = userRecord.twoFactorEnabled === true;
		}
	});

	/**
	 * Step 1: Enable 2FA and get the TOTP URI for QR code display.
	 * This calls enable() to set up the 2FA secret on the server,
	 * then getTotpURI() to get the URI for the QR code.
	 */
	async function startEnrollment() {
		errorMessage = '';
		successMessage = '';
		isLoading = true;

		try {
			// First enable 2FA - this stores the secret and generates backup codes
			const enableResult = await authClient.twoFactor.enable({
				password: currentPassword
			});

			if (enableResult.error) {
				errorMessage = enableResult.error.message || 'Failed to enable 2FA.';
				isLoading = false;
				return;
			}

			// Extract backup codes from enable response
			// better-auth 1.7 types the answer by method; TOTP (the only one configured) carries the codes
			if (enableResult.data && 'backupCodes' in enableResult.data) {
				recoveryCodes = enableResult.data.backupCodes;
			}

			// Get the TOTP URI for QR code scanning
			const uriResult = await authClient.twoFactor.getTotpUri({
				password: currentPassword
			});

			if (uriResult.error) {
				errorMessage = uriResult.error.message || 'Failed to generate QR code.';
				isLoading = false;
				return;
			}

			if (uriResult.data?.totpURI) {
				totpUri = uriResult.data.totpURI;
				qrCodeDataUrl = await QRCode.toDataURL(totpUri, {
					width: 256,
					margin: 2
				});
				enrollmentStep = 'qr-display';
			}
		} catch (_error) {
			errorMessage = 'An unexpected error occurred. Please try again.';
		}

		isLoading = false;
	}

	/**
	 * Step 2: Verify the TOTP code from the authenticator app
	 * to confirm the user has set it up correctly.
	 */
	async function verifySetup() {
		errorMessage = '';
		isLoading = true;

		try {
			const verifyResult = await authClient.twoFactor.verifyTotp({
				code: verificationCode
			});

			if (verifyResult.error) {
				errorMessage = verifyResult.error.message || 'Invalid code. Please try again.';
				isLoading = false;
				return;
			}

			hasTwoFactorEnabled = true;
			enrollmentStep = 'recovery-codes';
			successMessage = 'Two-factor authentication has been enabled.';
		} catch (_error) {
			errorMessage = 'An unexpected error occurred. Please try again.';
		}

		isLoading = false;
	}

	/** Disable 2FA for the current user. */
	async function disableTwoFactor() {
		errorMessage = '';
		successMessage = '';
		isLoading = true;

		try {
			const { error: disableError } = await authClient.twoFactor.disable({
				password: disablePassword
			});

			if (disableError) {
				errorMessage = disableError.message || 'Failed to disable 2FA.';
				isLoading = false;
				return;
			}

			hasTwoFactorEnabled = false;
			enrollmentStep = 'idle';
			disablePassword = '';
			successMessage = 'Two-factor authentication has been disabled.';
		} catch (_error) {
			errorMessage = 'An unexpected error occurred. Please try again.';
		}

		isLoading = false;
	}

	/** Reset the enrollment flow to the initial state. */
	function resetFlow() {
		enrollmentStep = 'idle';
		currentPassword = '';
		verificationCode = '';
		totpUri = '';
		qrCodeDataUrl = '';
		recoveryCodes = [];
		errorMessage = '';
		successMessage = '';
	}
</script>

<svelte:head><title>Chronolog · Settings · Two-factor</title></svelte:head>

<div class="mx-auto max-w-2xl">
	<nav class="mb-6 flex items-center gap-2 text-sm text-ink-faint" aria-label="Breadcrumb">
		<a href="/settings" class="hover:text-ink-soft">Settings</a>
		<span class="text-ink-faint">/</span>
		<span class="font-medium text-ink">Two-factor authentication</span>
	</nav>

	<h1 class="mb-2 text-2xl font-bold text-ink">Two-Factor Authentication</h1>
	<p class="mb-8 text-ink-muted">
		Add an extra layer of security to your account using a TOTP authenticator app.
	</p>

	{#if errorMessage}
		<div class="mb-6 rounded-md bg-rust-50 p-4 text-sm text-rust-700">
			{errorMessage}
		</div>
	{/if}

	{#if successMessage}
		<div class="mb-6 rounded-md bg-leaf-50 p-4 text-sm text-leaf-700">
			{successMessage}
		</div>
	{/if}

	{#if hasTwoFactorEnabled && enrollmentStep === 'idle'}
		{@render twoFactorEnabledView()}
	{:else if enrollmentStep === 'idle'}
		{@render enrollmentStartView()}
	{:else if enrollmentStep === 'qr-display'}
		{@render qrCodeView()}
	{:else if enrollmentStep === 'recovery-codes'}
		{@render recoveryCodesView()}
	{/if}
</div>

{#snippet twoFactorEnabledView()}
	<div class="rounded-lg border border-leaf-200 bg-leaf-50 p-6">
		<div class="mb-4 flex items-center gap-2">
			<span class="inline-block h-3 w-3 rounded-full bg-leaf-500"></span>
			<span class="font-medium text-leaf-800">Two-factor authentication is enabled</span>
		</div>

		<p class="mb-6 text-sm text-ink-muted">
			To disable 2FA, enter your password below.
		</p>

		<div class="space-y-4">
			<div>
				<label for="disable-password" class="block text-sm font-medium text-ink-soft">
					Password
				</label>
				<input
					id="disable-password"
					type="password"
					bind:value={disablePassword}
					class="mt-1 block w-full rounded-md input-base px-3 py-2"
					placeholder="Enter your password"
				/>
			</div>

			<button
				onclick={disableTwoFactor}
				disabled={isLoading || !disablePassword}
				class="rounded-md btn-danger px-4 py-2 disabled:opacity-50"
			>
				{isLoading ? 'Disabling...' : 'Disable 2FA'}
			</button>
		</div>
	</div>
{/snippet}

{#snippet enrollmentStartView()}
	<div class="rounded-lg border border-divider bg-surface p-6 shadow-sm">
		<p class="mb-6 text-sm text-ink-muted">
			Use an authenticator app like Google Authenticator, Authy, or 1Password to scan a QR code.
		</p>

		<div class="space-y-4">
			<div>
				<label for="current-password" class="block text-sm font-medium text-ink-soft">
					Password
				</label>
				<input
					id="current-password"
					type="password"
					bind:value={currentPassword}
					class="mt-1 block w-full rounded-md input-base px-3 py-2"
					placeholder="Enter your password to begin"
				/>
			</div>

			<button
				onclick={startEnrollment}
				disabled={isLoading || !currentPassword}
				class="rounded-md btn-primary px-4 py-2 disabled:opacity-50"
			>
				{isLoading ? 'Setting up...' : 'Enable 2FA'}
			</button>
		</div>
	</div>
{/snippet}

{#snippet qrCodeView()}
	<div class="rounded-lg border border-divider bg-surface p-6 shadow-sm">
		<h2 class="mb-4 text-lg font-semibold text-ink">Scan the QR Code</h2>

		<p class="mb-4 text-sm text-ink-muted">
			Scan this QR code with your authenticator app, then enter the 6-digit code below to verify.
		</p>

		<div class="mb-6 flex justify-center">
			{#if qrCodeDataUrl}
				<img src={qrCodeDataUrl} alt="TOTP QR Code" class="rounded-lg" width="256" height="256" />
			{/if}
		</div>

		<details class="mb-6">
			<summary class="cursor-pointer text-sm text-ink-faint hover:text-ink-soft">
				Cannot scan? Enter the URI manually
			</summary>
			<code class="mt-2 block break-all rounded-md bg-chalk-100 p-3 text-xs text-ink-soft">
				{totpUri}
			</code>
		</details>

		<div class="space-y-4">
			<div>
				<label for="verification-code" class="block text-sm font-medium text-ink-soft">
					Verification Code
				</label>
				<input
					id="verification-code"
					type="text"
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength="6"
					bind:value={verificationCode}
					class="mt-1 block w-full rounded-md input-base px-3 py-2"
					placeholder="Enter 6-digit code"
				/>
			</div>

			<div class="flex gap-3">
				<button
					onclick={verifySetup}
					disabled={isLoading || verificationCode.length !== 6}
					class="rounded-md btn-primary px-4 py-2 disabled:opacity-50"
				>
					{isLoading ? 'Verifying...' : 'Verify & Enable'}
				</button>

				<button
					onclick={resetFlow}
					class="rounded-md btn-secondary px-4 py-2"
				>
					Cancel
				</button>
			</div>
		</div>
	</div>
{/snippet}

{#snippet recoveryCodesView()}
	<div class="rounded-lg border border-ochre-200 bg-ochre-50 p-6">
		<h2 class="mb-2 text-lg font-semibold text-ink">Save Your Recovery Codes</h2>

		<p class="mb-4 text-sm text-ink-muted">
			These recovery codes can be used to access your account if you lose your authenticator device.
			Each code can only be used once. <strong>Save them in a secure location.</strong>
		</p>

		<div class="mb-6 rounded-md bg-surface p-4 font-mono text-sm">
			{#each recoveryCodes as recoveryCode (recoveryCode)}
				<div class="py-1 text-ink">{recoveryCode}</div>
			{/each}
		</div>

		<button
			onclick={resetFlow}
			class="rounded-md btn-primary px-4 py-2"
		>
			I have saved my codes
		</button>
	</div>
{/snippet}
