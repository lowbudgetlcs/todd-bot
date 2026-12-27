import { describe, it, expect } from 'vitest';
import { easternDay, lblcsWeek, parseEasternInput } from '../src/easternTime.ts';

const parse = (date: string, time: string, now = '2026-09-01T00:00:00Z') => {
  const at = parseEasternInput(date, time, new Date(now));
  return typeof at === 'string' ? at : at.toISOString();
};
const week = (now: string, offset = 0) => {
  const { from, to } = lblcsWeek(offset, new Date(now));
  return [from.toISOString(), to.toISOString()];
};

describe('parseEasternInput', () => {
  it('follows daylight saving: 8 PM is 00:00Z in October and 01:00Z in January', () => {
    expect(parse('10/13', '8:00 PM')).toBe('2026-10-14T00:00:00.000Z');
    expect(parse('1/13', '8:00 PM')).toBe('2027-01-14T01:00:00.000Z');
  });

  it('is right on the days the clocks change', () => {
    expect(parse('11/1/2026', '12:30 AM')).toBe('2026-11-01T04:30:00.000Z');
    expect(parse('11/1/2026', '8 PM')).toBe('2026-11-02T01:00:00.000Z');
    expect(parse('3/14/2027', '1:00 AM')).toBe('2027-03-14T06:00:00.000Z');
    expect(parse('3/14/2027', '3:00 AM')).toBe('2027-03-14T07:00:00.000Z');
  });

  it.each(['8pm', '8 PM', '8:00PM', '8:00 p.m.', '8:00PM EST', '8:00 pm et'])('reads "%s"', time => {
    expect(parse('10/13/26', time)).toBe('2026-10-14T00:00:00.000Z');
  });

  it('reads noon and midnight', () => {
    expect(parse('10/13', '12:00 PM')).toBe('2026-10-13T16:00:00.000Z');
    expect(parse('10/13', '12:00 AM')).toBe('2026-10-13T04:00:00.000Z');
  });

  it.each([
    ['10/13', '8:00', 'AM or PM'],
    ['10/13', '20:00', 'AM or PM'],
    ['10/13', '13:00 PM', 'not a real time'],
    ['10/13', '8:75 PM', 'not a real time'],
    ['Tuesday', '8:00 PM', "can't read the date"],
    ['2/30', '8:00 PM', 'not a real date'],
    ['13/1', '8:00 PM', 'not a real date'],
  ])('refuses %s %s', (date, time, reason) => {
    expect(parse(date, time)).toContain(reason);
  });

  it('refuses the past, and does not push a recent date to next year', () => {
    expect(parse('10/13', '8:00 PM', '2026-10-14T00:00:01Z')).toContain('in the past');
    expect(parse('10/13/2025', '8:00 PM')).toContain('in the past');
  });
});

describe('lblcsWeek', () => {
  it('runs Wednesday to Wednesday in New York', () => {
    const expected = ['2026-10-07T04:00:00.000Z', '2026-10-14T04:00:00.000Z'];
    // 11:30 PM Tuesday is still this week; 12:30 AM Wednesday is the next.
    expect(week('2026-10-14T03:30:00Z')).toEqual(expected);
    expect(week('2026-10-07T04:00:00Z')).toEqual(expected);
    expect(week('2026-10-14T04:30:00Z')[0]).toBe(expected[1]);
  });

  it('is an hour longer or shorter when the clocks change', () => {
    expect(week('2026-10-30T12:00:00Z')).toEqual([
      '2026-10-28T04:00:00.000Z',
      '2026-11-04T05:00:00.000Z',
    ]);
    expect(week('2027-03-12T12:00:00Z')).toEqual([
      '2027-03-10T05:00:00.000Z',
      '2027-03-17T04:00:00.000Z',
    ]);
  });

  it('moves by weeks, across a year end', () => {
    expect(week('2026-12-31T12:00:00Z', 1)[0]).toBe('2027-01-06T05:00:00.000Z');
    expect(week('2026-12-31T12:00:00Z', -1)[0]).toBe('2026-12-23T05:00:00.000Z');
  });
});

it('names the New York day, not the UTC one', () => {
  expect(easternDay(new Date('2026-10-14T00:00:00Z'))).toBe('Tuesday, October 13');
});
