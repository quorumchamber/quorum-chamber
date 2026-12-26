import { Fragment } from 'react';

export function Words({ children }: { children: string }) {
  const parts = children.split(' ');
  return (
    <>
      {parts.map((w, i) => (
        <Fragment key={i}>
          <span className="w"><span style={{ ['--wi' as string]: i }}>{w}</span></span>
          {i < parts.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </>
  );
}
