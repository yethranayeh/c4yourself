const segmentSeparator = "/";
const anySegments = "**";

function escapeRegExp(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

// Within one segment, `*` matches any characters and `?` matches one character, never a "/"
function segmentSource(segment: string): string {
  return [...segment]
    .map((character) => {
      if (character === "*") {
        return "[^/]*";
      }
      if (character === "?") {
        return "[^/]";
      }
      return escapeRegExp(character);
    })
    .join("");
}

/**
 * Compiles a glob into a regular expression that matches a whole "/"-separated path.
 * `*` matches any characters within a segment, `?` one character within a segment,
 * and a segment that is exactly `**` matches any number of segments. A leading "./" is ignored.
 */
export function globToRegExp(glob: string): RegExp {
  const segments = glob.replace(/^\.\//, "").split(segmentSeparator);
  const source = segments
    .map((segment, index) => {
      const isLast = index === segments.length - 1;
      if (segment === anySegments) {
        return isLast ? ".*" : "(?:[^/]+/)*";
      }
      return isLast ? segmentSource(segment) : `${segmentSource(segment)}/`;
    })
    .join("");
  return new RegExp(`^${source}$`);
}
