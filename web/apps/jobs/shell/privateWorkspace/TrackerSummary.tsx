import { columns, entries, payInputInvalid, value, type Row, type Sheet } from './TrackerBook';

export function Overview({ sheet }: { sheet: Sheet }) {
  const { rows } = sheet;
  return (
    <>
      <div className="jt-scroll" tabIndex={0} role="region" aria-label="Application totals">
        <table>
          <thead>
            <tr>
              {columns(sheet).map((col) => (
                <th key={col} scope="col">
                  {value(rows[5], col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries(sheet)
              .filter((n) => n <= 13)
              .map((n) => (
                <tr key={n}>
                  <th scope="row">{value(rows[n], 'A')}</th>
                  {['B', 'C', 'D', 'E', 'F'].map((col) => (
                    <td key={col}>{value(rows[n], col)}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="jt-pair">
        {['AB', 'DE'].map((pair) => (
          <section key={pair}>
            <h3>
              {value(rows[15], pair.charAt(0))} {pair === 'DE' && value(rows[15], 'E')}
            </h3>
            <dl>
              {[16, 17, 18, 19, 20, 21].map((i) => (
                <div key={i}>
                  <dt>{value(rows[i], pair.charAt(0))}</dt>
                  <dd>{value(rows[i], pair.charAt(1))}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {[23, 24, 25].map((i) => (
        <p key={i} className="jt-intro">
          {value(rows[i], 'A')}
        </p>
      ))}
    </>
  );
}

export const inputs = [6, 7, 8, 9, 10, 11, 12];
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export function Pay({
  sheet: { rows },
  change,
}: {
  sheet: Sheet;
  change: (n: number, row: Row) => void;
}) {
  return (
    <>
      <div className="jt-pair">
        {inputs.map((n) => {
          const current = value(rows[n], 'C');
          const invalid = payInputInvalid(n, current);
          return (
            <label key={n} className="jt-field">
              <span>
                {value(rows[n], 'B')} <small>{value(rows[n], 'A')}</small>
              </span>
              <input
                type="number"
                autoComplete="off"
                aria-label={value(rows[n], 'B')}
                min={0}
                step={n === 8 ? 1 : 'any'}
                value={current}
                aria-invalid={invalid}
                onChange={(e) =>
                  change(n, { ...rows[n], C: { text: e.target.value, numeric: true } })
                }
              />
              <small>
                {invalid
                  ? n === 11
                    ? 'Enter a positive number of hours.'
                    : n === 8
                      ? 'Enter a whole number of tasks, zero or more.'
                      : 'Enter zero or more.'
                  : value(rows[n], 'D')}
              </small>
            </label>
          );
        })}
      </div>
      <h3>Pay comparison · USD</h3>
      <div
        className="jt-scroll"
        role="region"
        aria-label="Gross and hourly pay"
        tabIndex={0}
        aria-live="polite"
      >
        <table>
          <thead>
            <tr>
              {['A', 'B', 'C', 'D'].map((c) => (
                <th key={c} scope="col">
                  {value(rows[14], c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[15, 16, 17].map((n) => (
              <tr key={n}>
                <th scope="row">{value(rows[n], 'A')}</th>
                {['B', 'C'].map((c) => (
                  <td key={c}>
                    {value(rows[n], c) ? dollars.format(Number(value(rows[n], c))) : '—'}
                  </td>
                ))}
                <td>{value(rows[n], 'D')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="jt-intro">{value(rows[19], 'A')}</p>
    </>
  );
}
