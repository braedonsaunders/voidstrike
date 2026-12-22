interface KeyArtProps {
  /** Name of a picture in public/art. */
  name: string;
  /** Where the most important part of the picture is, for screens of other shapes. */
  focus?: string;
  children?: React.ReactNode;
}

/** A painting that fills the screen and slowly drifts closer. */
export function KeyArt({ name, focus = '50% 50%', children }: KeyArtProps) {
  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element -- already in its final size and format */}
      <img
        src={`/art/${name}.webp`}
        alt=""
        decoding="async"
        fetchPriority="high"
        className="key-art h-full w-full object-cover"
        style={{ objectPosition: focus }}
      />
      <div className="absolute inset-0 bg-linear-to-t from-black via-black/10 to-black/40" />
      {children}
    </div>
  );
}
