// Remembers the values the user typed into the popup fields, so that filling
// the fields again for the same page does not replace them.
export interface EditedFields {
	page?: string;
	values: Map<string, string | boolean>;
}

export function createEditedFields(): EditedFields {
	return { values: new Map() };
}

// Sites can add these to the address of the page that is already open (Reddit adds screen_view_count).
const TRACKING_PARAMS = /^(screen_view_count|utm_\w+)$/;

// Identifies the page in a tab. Tracking parameters and section anchors do not make it another page,
// but a hash that is a route (#/inbox or #!inbox) does.
export function getPageKey(tabId: number | undefined, url: string): string {
	try {
		const parsed = new URL(url);
		if (!/^#[/!]/.test(parsed.hash)) parsed.hash = '';
		for (const name of [...parsed.searchParams.keys()]) {
			if (TRACKING_PARAMS.test(name)) parsed.searchParams.delete(name);
		}
		url = parsed.toString();
	} catch {
		// Not a full URL, so compare it as it is
	}
	return `${tabId}-${url}`;
}

// Call before filling the fields. Edits made on another page are dropped.
export function setEditedFieldsPage(editedFields: EditedFields, page: string): void {
	if (editedFields.page !== undefined && editedFields.page !== page) {
		editedFields.values.clear();
	}
	editedFields.page = page;
}

// Returns the value the user typed, or the template value if the field was not edited.
export function keepEditedValue<T extends string | boolean>(editedFields: EditedFields, fieldId: string, templateValue: T): T {
	const editedValue = editedFields.values.get(fieldId);
	return typeof editedValue === typeof templateValue ? editedValue as T : templateValue;
}
