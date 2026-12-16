import { expect, test } from 'vitest';
import {
  courierJob,
  merchantPage,
  resultsFile,
  reviewConsignments,
} from '../packages/core/courier-forms';
const sample =
  'Invoice,Name,Phone,Address,COD\r\nA-0001,Rumana,01712345482,Dhaka,290';
const url = 'https://merchant.pathao.com/fixture/bulk';
test('limits courier tools to the chosen provider and an exact secure page', () => {
  expect(merchantPage('Pathao Courier', url)).toBe(url);
  for (const bad of [
    url + '#',
    url + '?code=123',
    url.replace('https', 'http'),
    url.replace('merchant.', ''),
    url.replace('.com/', '.com.invalid/'),
    url.replace('//', '//admin@'),
    url.replace('.com/', '.com:8000/'),
  ])
    expect(() => merchantPage('Pathao Courier', bad)).toThrow();
  expect(() => merchantPage('RedX', url)).toThrow();
});
test('keeps names, phones and addresses out of the result page', () => {
  const fill = courierJob('Pathao Courier', url, 'fill', sample);
  expect(fill.values[0][2]).toBe('01712345482');
  const read = courierJob('Pathao Courier', url, 'read', sample);
  expect(read.values).toHaveLength(0);
  expect(read.invoices).toEqual(['A-0001']);
  expect(JSON.stringify(read)).not.toMatch(/Rumana|01712345482|Dhaka/);
});
test('rejects sensitive headings, formula cells, ambiguous and repeated invoices', () => {
  for (const text of [
    sample.replace('Name', 'OTP'),
    sample.replace('Phone', 'Password'),
    sample.replace('Address', 'API Key'),
    sample.replace('Name', 'Invoice ID'),
    sample.replace('Rumana', '=1+1'),
    sample + '\nA-0001,Mina,012,Dhaka,100',
  ])
    expect(() => courierJob('Pathao Courier', url, 'fill', text)).toThrow();
});
test('matches by invoice and carrier, never row position', () => {
  const ids = ['A-0001', 'A-0002'];
  const text = resultsFile('RedX', [
    { invoice: ids[1], tracking: 'RX-001' },
    { invoice: ids[0], tracking: 'RX-002' },
  ]);
  expect(reviewConsignments('RedX', ids, text).get(ids[0])).toBe('RX-002');
  expect(() => reviewConsignments('Steadfast', ids, text)).toThrow();
  for (const bad of [
    text.replace('RX-001', 'rx-002'),
    text.replace('A-0001', 'A-0002'),
    text.replace('A-0002', 'B-0002'),
    text.replace('RX-001', '=1+1'),
    text.replace('Consignment ID', 'Amount'),
  ])
    expect(() => reviewConsignments('RedX', ids, bad)).toThrow();
});
