type OrgNode = {
  id: string
  role: string
  roleLines?: [string, string]
  photoSrc?: string
  cx: number
  cy: number
  fill: string
  textFill: string
  ring: string
}

const NODES: OrgNode[] = [
  {
    id: 'ceo',
    role: 'CEO',
    cx: 200,
    cy: 48,
    fill: '#1f4214',
    textFill: '#ffffff',
    ring: '#1f4214',
  },
  {
    id: 'designer',
    role: 'Product Designer',
    roleLines: ['Product', 'Designer'],
    photoSrc: '/images/team/chinyere-achoromadu.jpg',
    cx: 60,
    cy: 202,
    fill: '#fdf2f7',
    textFill: '#1f4214',
    // Same female border as family-tree avatars
    ring: '#e879a9',
  },
  {
    id: 'lead',
    role: 'Lead Developer',
    roleLines: ['Lead', 'Developer'],
    photoSrc: '/images/team/henry-nwachinemere.jpg',
    cx: 200,
    cy: 202,
    fill: '#ebf3fa',
    textFill: '#1f4214',
    // Same male border as family-tree avatars
    ring: '#5b8fd4',
  },
  {
    id: 'dev',
    role: 'Developer',
    photoSrc: '/images/team/halima-mamman-biu.jpg',
    cx: 340,
    cy: 202,
    fill: '#fdf2f7',
    textFill: '#1f4214',
    // Same female border as family-tree avatars
    ring: '#e879a9',
  },
]

const R = 42
const LABEL_GAP = 16

function OrgNodeCircle({ node }: { node: OrgNode }) {
  const clipId = `org-clip-${node.id}`
  const hasPhoto = Boolean(node.photoSrc)
  const labelY = node.cy + R + LABEL_GAP

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <circle cx={node.cx} cy={node.cy} r={R} />
        </clipPath>
      </defs>

      <circle cx={node.cx} cy={node.cy} r={R} fill={node.fill} />

      {hasPhoto ? (
        <image
          href={node.photoSrc}
          x={node.cx - R}
          y={node.cy - R}
          width={R * 2}
          height={R * 2}
          preserveAspectRatio="xMidYMin slice"
          clipPath={`url(#${clipId})`}
        />
      ) : null}

      <circle cx={node.cx} cy={node.cy} r={R} fill="none" stroke={node.ring} strokeWidth="3" />

      {hasPhoto ? (
        node.roleLines ? (
          <text
            x={node.cx}
            y={labelY}
            textAnchor="middle"
            fill={node.textFill}
            fontSize="11"
            fontWeight="800"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            <tspan x={node.cx} dy="0">
              {node.roleLines[0]}
            </tspan>
            <tspan x={node.cx} dy="13">
              {node.roleLines[1]}
            </tspan>
          </text>
        ) : (
          <text
            x={node.cx}
            y={labelY + 4}
            textAnchor="middle"
            fill={node.textFill}
            fontSize="12"
            fontWeight="800"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            {node.role}
          </text>
        )
      ) : (
        <text
          x={node.cx}
          y={node.cy + 5}
          textAnchor="middle"
          fill="#ffffff"
          fontSize="14"
          fontWeight="800"
          fontFamily="system-ui, -apple-system, sans-serif"
          letterSpacing="0.02em"
        >
          {node.role}
        </text>
      )}
    </g>
  )
}

export default function AboutOrgChart() {
  return (
    <div
      className="about-org-chart"
      role="img"
      aria-label="Team structure: CEO with Product Designer, Lead Developer, and Developer"
    >
      <svg
        className="about-org-svg"
        viewBox="0 0 400 300"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M200 90v40M60 130h280M60 130v30M200 130v30M340 130v30"
          stroke="#477334"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {NODES.map((node) => (
          <OrgNodeCircle key={node.id} node={node} />
        ))}
      </svg>
    </div>
  )
}
