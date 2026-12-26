const PATHS = {
  Live: 'M3 12h4l3-8 4 16 3-8h4',
  Predict: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  Chat: 'M4 5h16v11H10l-5 4v-4H4z',
  Ask: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
  Card: 'M4 5h16v14H4zM4 10h16M10 10v9',
  Bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  User: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 8 0 0 1 16 0',
  Send: 'M12 20V5M5 12l7-7 7 7',
  Full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  Close: 'M5 5l14 14M19 5L5 19',
}
export type IconName = keyof typeof PATHS

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
      <path d={PATHS[name]} />
    </svg>
  )
}
