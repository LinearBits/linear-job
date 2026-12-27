import { describe, expect, it } from 'vitest';
import { availabilityAnswers, withReadyAnswers } from './readyAnswers';

// A Thursday, so two working days on is the next Monday.
const now = new Date('2027-03-04T09:00:00Z');

describe('ready answers', () => {
  it('offers real working days and the time zone', () => {
    const [first, ...rest] = availabilityAnswers(now, 'Africa/Cairo');
    expect(first?.value).toBe('on Monday, Mar 8 or Tuesday, Mar 9, between 10 AM and 4 PM (GMT+2)');
    expect(rest).toHaveLength(3);
  });

  it('adds them where a template asks when the person is free', () => {
    const [free] = withReadyAnswers([{ key: 'availability', label: 'Times' }], { now }) ?? [];
    expect(free?.options).toHaveLength(4);
    expect(free?.defaultValue).toBeUndefined();
  });

  it('offers a saved salary without writing it in', () => {
    const pay = { key: 'my_range', label: 'Your range', options: [{ value: 'open' }] };
    const [withPay] = withReadyAnswers([pay], { now, salary: ' $90,000 a year ' }) ?? [];
    expect(withPay?.options?.map((option) => option.value)).toEqual(['$90,000 a year', 'open']);
    expect(withPay?.defaultValue).toBeUndefined();
    expect(withReadyAnswers([pay], { now })).toEqual([pay]);
  });
});
