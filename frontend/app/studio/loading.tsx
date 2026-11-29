import { StudioChrome } from './chrome';

export default function StudioLoading() {
  return (
    <StudioChrome>
      <div className="py-10 sm:py-15" role="status" aria-label="Loading Studio">
        <div className="studio-skeleton h-12 w-40 bg-line" aria-hidden="true" />
        <div className="studio-skeleton mt-4 h-4 w-56 max-w-full bg-line" aria-hidden="true" />
        <div className="mt-7 grid items-start gap-5 border-t border-line pt-7 md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.47fr)]">
          <div className="studio-skeleton h-44 border border-line bg-panel" aria-hidden="true" />
          <div className="studio-skeleton h-32 border border-line bg-panel" aria-hidden="true" />
        </div>
      </div>
    </StudioChrome>
  );
}
