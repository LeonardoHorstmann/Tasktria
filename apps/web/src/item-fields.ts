// SPDX-License-Identifier: GPL-3.0-only
import { parseFieldValue, type CustomField, type FieldValue, type WorkItem } from '@tasktria/core';

type Values = WorkItem['customFields'];
type FieldMode = 'detached' | 'empty' | 'value';

export class ItemFields {
  private readers: (() => [string, FieldValue] | undefined)[] = [];

  constructor(private readonly container: HTMLElement) {}

  render(fields: readonly CustomField[], values: Values) {
    this.readers = [];
    this.container.replaceChildren();
    if (!fields.length) {
      const text = document.createElement('p');
      text.textContent = 'Create a reusable definition in Custom fields before attaching it to an item.';
      this.container.append(text);
      return;
    }
    for (const field of fields) {
      const current = values[field.id];
      const row = document.createElement('div');
      row.className = 'custom-field-row';
      row.dataset.fieldId = field.id;
      const attachment = document.createElement('label');
      attachment.textContent = field.name;
      const mode = document.createElement('select');
      mode.dataset.mode = '';
      mode.append(new Option('Detached', 'detached'), new Option('Attached without a value', 'empty'), new Option('Attached with a value', 'value'));
      mode.value = current === undefined ? 'detached' : current === null ? 'empty' : 'value';
      attachment.append(mode);
      const inputLabel = document.createElement('label');
      inputLabel.textContent = 'Value for ' + field.name;
      const input = field.type === 'boolean' ? document.createElement('select') : document.createElement('input');
      input.dataset.value = '';
      if (input instanceof HTMLSelectElement) {
        input.append(new Option('True', 'true'), new Option('False', 'false'));
        input.value = current === false ? 'false' : 'true';
      } else {
        input.type = field.type;
        input.step = field.type === 'number' ? 'any' : '';
        input.value = current === undefined || current === null ? '' : String(current);
        input.required = field.type === 'date' || field.type === 'number';
      }
      inputLabel.append(input);
      const toggle = () => {
        input.disabled = mode.value !== 'value';
        inputLabel.hidden = input.disabled;
      };
      mode.addEventListener('change', toggle);
      toggle();
      row.append(attachment, inputLabel);
      this.container.append(row);

      this.readers.push(() => {
        const selection = mode.value as FieldMode;
        if (selection === 'detached') return undefined;
        if (selection === 'empty') return [field.id, null];
        return [field.id, parseFieldValue(field.type, input.value)];
      });
    }
  }

  values(): Values {
    const values: Values = {};
    for (const read of this.readers) {
      const entry = read();
      if (entry) values[entry[0]] = entry[1];
    }
    return values;
  }
}
