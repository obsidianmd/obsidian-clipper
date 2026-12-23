// Remembers the values the user typed into the popup fields, so that filling
// the fields again for the same page does not replace them.
export interface EditedFields {
	page?: string;
	values: Map<string, string | boolean>;
}

export function createEditedFields(): EditedFields {
	return { values: new Map() };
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
