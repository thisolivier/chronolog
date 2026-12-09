<script lang="ts">
	import { enhance } from '$app/forms';
	import AdminBreadcrumb from '#lib/components/admin/AdminBreadcrumb.svelte';
	import DeliverableCard from '#lib/components/admin/DeliverableCard.svelte';
	import FormFeedback from '#lib/components/admin/FormFeedback.svelte';
	import { escapeCancels, closeOnSuccess } from '#lib/components/admin/form-enhancers.ts';
	import ContractMark from '#lib/components/identity/ContractMark.svelte';
	import TilePicker from '#lib/components/identity/TilePicker.svelte';
	import { contractDirectory } from '#lib/stores/contract-directory.svelte.ts';

	let { data, form } = $props();

	let isEditingContract = $state(false);
	/** The icon chosen in the open form; reset from the saved one each time the form opens */
	let chosenTileIndex = $state(0);

	function startEditing() {
		chosenTileIndex = data.tileIndex;
		isEditingContract = true;
	}
	let showCreateDeliverableForm = $state(false);

	let actionBase = $derived(`/admin/clients/${data.client.id}/contracts/${data.contract.id}`);
</script>

<svelte:head><title>Chronolog · Settings · {data.contract.name}</title></svelte:head>

<div class="space-y-6">
	<AdminBreadcrumb
		items={[
			{ label: 'Clients', href: '/admin/clients' },
			{ label: data.client.name, href: `/admin/clients/${data.client.id}` },
			{ label: data.contract.name }
		]}
	/>

	<FormFeedback {form} />

	<!-- Contract Header -->
	<div class="rounded-lg border border-divider bg-surface p-6 shadow-sm">
		{#if isEditingContract}
			<form
				method="POST"
				action="{actionBase}?/updateContract"
				use:enhance={closeOnSuccess(() => {
					isEditingContract = false;
					// Marks elsewhere read the tile from the contract directory: no stale tile before the sidebar reloads
					contractDirectory.setPatternIndex(data.contract.id, chosenTileIndex);
				})}
				use:escapeCancels={() => (isEditingContract = false)}
				class="space-y-4"
			>
				<div class="flex items-center gap-3">
					<ContractMark contractName={data.contract.name} contractId={data.contract.id} patternIndex={chosenTileIndex} colorIndex={data.client.colorIndex} size="lg" />
					<h2 class="text-lg font-medium text-ink">Edit Contract</h2>
				</div>
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label for="edit-contract-name" class="block text-sm font-medium text-ink-soft">Name</label>
						<input
							id="edit-contract-name"
							name="name"
							type="text"
							required
							value={data.contract.name}
							class="mt-1 block w-full rounded-md input-base px-3 py-2"
						/>
					</div>
					<div>
						<label for="edit-contract-desc" class="block text-sm font-medium text-ink-soft">Description</label>
						<input
							id="edit-contract-desc"
							name="description"
							type="text"
							value={data.contract.description || ''}
							class="mt-1 block w-full rounded-md input-base px-3 py-2"
						/>
					</div>
				</div>
				<div class="flex items-center gap-2">
					<input
						id="edit-contract-active"
						name="is_active"
						type="checkbox"
						checked={data.contract.isActive}
						class="h-4 w-4 rounded border-line text-pine-600 focus:ring-focus"
					/>
					<label for="edit-contract-active" class="text-sm text-ink-soft">Active</label>
				</div>
				<TilePicker bind:value={chosenTileIndex} colorIndex={data.client.colorIndex} />
				<div class="flex justify-end gap-2">
					<button type="button" onclick={() => (isEditingContract = false)} class="rounded-md btn-secondary px-4 py-2 text-sm">Cancel</button>
					<button type="submit" class="rounded-md btn-primary px-4 py-2 text-sm font-medium">Save</button>
				</div>
			</form>
		{:else}
			<div class="flex items-center justify-between">
				<div>
					<div class="flex items-center gap-3">
						<ContractMark contractName={data.contract.name} contractId={data.contract.id} patternIndex={data.tileIndex} colorIndex={data.client.colorIndex} size="lg" />
						<h2 class="text-xl font-semibold text-ink">{data.contract.name}</h2>
						<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium {data.contract.isActive ? 'bg-leaf-100 text-leaf-800' : 'bg-chalk-100 text-ink'}">
							{data.contract.isActive ? 'Active' : 'Inactive'}
						</span>
					</div>
					{#if data.contract.description}
						<p class="mt-1 text-sm text-ink-faint">{data.contract.description}</p>
					{/if}
				</div>
				<button
					onclick={startEditing}
					data-testid="edit-contract-button"
					class="rounded-md btn-secondary px-3 py-1.5 text-sm"
				>
					Edit Contract
				</button>
			</div>
		{/if}
	</div>

	<!-- Deliverables Section -->
	<div class="space-y-4">
		<div class="flex items-center justify-between">
			<h3 class="text-lg font-medium text-ink">Deliverables</h3>
			{#if !showCreateDeliverableForm}
				<button
					onclick={() => (showCreateDeliverableForm = true)}
					class="rounded-md btn-primary px-4 py-2 text-sm font-medium"
				>
					Add Deliverable
				</button>
			{/if}
		</div>

		{#if showCreateDeliverableForm}
			<div class="rounded-lg border border-divider bg-surface p-6 shadow-sm">
				<h4 class="mb-4 text-base font-medium text-ink">New Deliverable</h4>
				<form
					method="POST"
					action="{actionBase}?/createDeliverable"
					use:enhance={closeOnSuccess(() => (showCreateDeliverableForm = false))}
					use:escapeCancels={() => (showCreateDeliverableForm = false)}
					class="space-y-4"
				>
					<div class="grid gap-4 sm:grid-cols-2">
						<div>
							<label for="new-deliverable-name" class="block text-sm font-medium text-ink-soft">Name</label>
							<input
								id="new-deliverable-name"
								name="name"
								type="text"
								required
								class="mt-1 block w-full rounded-md input-base px-3 py-2"
								placeholder="Development Work"
							/>
						</div>
						<div>
							<label for="new-deliverable-order" class="block text-sm font-medium text-ink-soft">Sort Order</label>
							<input
								id="new-deliverable-order"
								name="sort_order"
								type="number"
								value="0"
								class="mt-1 block w-full rounded-md input-base px-3 py-2"
							/>
						</div>
					</div>
					<div class="flex justify-end gap-2">
						<button type="button" onclick={() => (showCreateDeliverableForm = false)} class="rounded-md btn-secondary px-4 py-2 text-sm">Cancel</button>
						<button type="submit" class="rounded-md btn-primary px-4 py-2 text-sm font-medium">Create Deliverable</button>
					</div>
				</form>
			</div>
		{/if}

		{#if data.deliverables.length === 0}
			<div class="rounded-lg border border-divider bg-surface p-8 text-center shadow-sm">
				<p class="text-ink-faint">No deliverables yet. Add a deliverable to this contract.</p>
			</div>
		{:else}
			<div class="space-y-4">
				{#each data.deliverables as deliverable (deliverable.id)}
					<DeliverableCard {deliverable} {actionBase} />
				{/each}
			</div>
		{/if}
	</div>
</div>
