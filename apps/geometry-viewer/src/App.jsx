import { useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { Grid, Line, OrbitControls, PerspectiveCamera } from '@react-three/drei'
import {
  Box, ChevronDown, Crosshair, Download, Eye, Folder,
  Layers3, Maximize2, MousePointer2, Ruler, Search, Settings,
  Trash2, Upload,
} from 'lucide-react'
import './App.css'

const seededPointPositions = () => {
  const positions = []
  for (let ix = 0; ix < 26; ix += 1) {
    for (let iz = 0; iz < 18; iz += 1) {
      const x = (ix - 12.5) * 0.26
      const z = (iz - 8.5) * 0.26
      const terrace = ix > 15 ? 0.38 : ix > 10 ? 0.18 : 0
      const y = 0.42 + Math.sin(ix * 0.42) * 0.12 + Math.cos(iz * 0.36) * 0.1 + terrace
      if ((ix * 7 + iz * 11) % 29 !== 0) positions.push(x, y, z)
    }
  }
  return new Float32Array(positions)
}

function PointCloud({ selectedPoint, onSelect }) {
  const positions = useMemo(() => seededPointPositions(), [])

  return (
    <points
      onClick={(event) => {
        event.stopPropagation()
        onSelect({ position: event.point, index: event.index ?? 0 })
      }}
    >
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.055} sizeAttenuation color="#55b6a6" transparent opacity={0.92} />
      {selectedPoint && (
        <mesh position={selectedPoint.position}>
          <sphereGeometry args={[0.09, 16, 16]} />
          <meshBasicMaterial color="#ffb45e" />
        </mesh>
      )}
    </points>
  )
}

function SceneObject({ selected, onSelect }) {
  return (
    <group
      position={[0.9, 0.7, -0.35]}
      onClick={(event) => {
        event.stopPropagation()
        onSelect('Reconstructed Surface')
      }}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.05, 1.22, 0.12, 48, 1, false]} />
        <meshStandardMaterial color={selected ? '#6ab8ac' : '#98aaa6'} roughness={0.82} metalness={0.05} side={2} />
      </mesh>
      <mesh position={[0, 0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.52, 0.018, 12, 48]} />
        <meshBasicMaterial color="#d1dfdb" />
      </mesh>
    </group>
  )
}

function MeasurementLine({ points }) {
  if (points.length < 2) return null
  return (
    <group>
      <Line points={points} color="#ffb45e" lineWidth={2} />
      {points.map((position, index) => (
        <mesh key={index} position={position}>
          <sphereGeometry args={[0.07, 12, 12]} />
          <meshBasicMaterial color="#ffb45e" />
        </mesh>
      ))}
    </group>
  )
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

function exportScene(format, pointCount) {
  if (format === 'json') {
    downloadFile('geometry-selection.json', JSON.stringify({ type: 'GeometrySelection', pointCount, exportedAt: new Date().toISOString() }, null, 2), 'application/json')
  } else if (format === 'csv') {
    const rows = Array.from({ length: pointCount }, (_, i) =>
      `${i},${(i % 26) * 0.26 - 3.25},${0.42 + Math.sin(i * 0.42) * 0.12},${Math.floor(i / 26) * 0.26 - 2.21}`
    )
    downloadFile('geometry-selection.csv', `id,x,y,z\n${rows.join('\n')}`, 'text/csv')
  } else {
    const lines = ['ply', 'format ascii 1.0', `element vertex ${pointCount}`, 'property float x', 'property float y', 'property float z', 'end_header']
    for (let i = 0; i < pointCount; i += 1) {
      lines.push(`${(i % 26) * 0.26 - 3.25} ${0.42 + Math.sin(i * 0.42) * 0.12} ${Math.floor(i / 26) * 0.26 - 2.21}`)
    }
    downloadFile('geometry-selection.ply', lines.join('\n'), 'text/plain')
  }
}

function App() {
  const [tool, setTool] = useState('select')
  const [selectedObject, setSelectedObject] = useState(null)
  const [selectedPoint, setSelectedPoint] = useState(null)
  const [measurementPoints, setMeasurementPoints] = useState([])
  const [showExport, setShowExport] = useState(false)
  const [cameraResetKey, setCameraResetKey] = useState(0)

  const positions = useMemo(() => seededPointPositions(), [])
  const pointCount = positions.length / 3
  const measurementDistance = measurementPoints.length === 2
    ? measurementPoints[0].distanceTo(measurementPoints[1])
    : null

  const handleSceneClick = (event) => {
    if (tool === 'measure') {
      event.stopPropagation()
      setMeasurementPoints((current) => current.length >= 2
        ? [event.point.clone()]
        : [...current, event.point.clone()])
    }
  }

  const handlePointSelect = (point) => {
    if (tool === 'select') setSelectedPoint(point)
  }

  return (
    <main className="workspace">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><Layers3 size={17} /></div>
          <span>RECON</span>
          <span className="project-name">/ Building 04</span>
        </div>
        <div className="top-actions">
          <button className="icon-button" title="Search"><Search size={17} /></button>
          <button className="icon-button" title="Settings"><Settings size={17} /></button>
          <button className="avatar" title="Profile">AR</button>
        </div>
      </header>

      <aside className="left-panel">
        <div className="panel-heading">
          <span>DATASETS</span>
          <button className="icon-button small" title="Upload dataset"><Upload size={15} /></button>
        </div>
        <div className="dataset-list">
          <button className="dataset active">
            <Folder size={16} />
            <span><strong>Building 04</strong><small>248,420 points</small></span>
            <ChevronDown size={14} />
          </button>
          <button className="dataset">
            <Box size={16} />
            <span><strong>Reconstructed mesh</strong><small>32,108 faces</small></span>
            <Eye size={14} />
          </button>
        </div>
        <div className="layers-heading">LAYERS</div>
        <label className="layer"><span className="layer-dot teal"></span><span>Point cloud</span><Eye size={14} /></label>
        <label className="layer"><span className="layer-dot sand"></span><span>Ground plane</span><Eye size={14} /></label>
        <label className="layer"><span className="layer-dot gray"></span><span>Mesh</span><Eye size={14} /></label>
      </aside>

      <section className="viewport">
        <div className="toolbar">
          <button className={tool === 'select' ? 'tool active' : 'tool'} onClick={() => setTool('select')} title="Select"><MousePointer2 size={16} /><span>Select</span></button>
          <button className={tool === 'measure' ? 'tool active' : 'tool'} onClick={() => setTool('measure')} title="Measure"><Ruler size={16} /><span>Measure</span></button>
          <button className="tool" onClick={() => { setSelectedPoint(null); setSelectedObject(null); setMeasurementPoints([]) }} title="Clear selection"><Trash2 size={16} /><span>Clear</span></button>
          <div className="toolbar-divider"></div>
          <button className="tool" onClick={() => setCameraResetKey((value) => value + 1)} title="Fit view"><Maximize2 size={16} /><span>Fit</span></button>
        </div>

        <Canvas
          shadows
          gl={{ preserveDrawingBuffer: true }}
          onPointerMissed={() => {
            if (tool === 'select') {
              setSelectedObject(null)
              setSelectedPoint(null)
            }
          }}
          onClick={handleSceneClick}
        >
          <PerspectiveCamera key={cameraResetKey} makeDefault position={[7, 5.5, 7]} fov={48} />
          <color attach="background" args={['#1d2422']} />
          <ambientLight intensity={1.5} />
          <directionalLight position={[5, 8, 4]} intensity={2} castShadow />
          <Grid
            position={[0, 0, 0]}
            args={[14, 14]}
            sectionSize={1}
            cellSize={0.25}
            sectionColor="#69736f"
            cellColor="#3b4541"
            fadeDistance={18}
            fadeStrength={1}
            infiniteGrid
          />
          <PointCloud selectedPoint={selectedPoint} onSelect={handlePointSelect} />
          <SceneObject selected={selectedObject === 'Reconstructed Surface'} onSelect={setSelectedObject} />
          <MeasurementLine points={measurementPoints} />
          <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={3} maxDistance={25} />
        </Canvas>

        <div className="axis-gizmo"><div className="axis-y">Y</div><div className="axis-x">X</div><div className="axis-z">Z</div><div className="axis-core"></div></div>
        {tool === 'measure' && (
          <div className="measure-status">
            <Ruler size={15} />
            <span>{measurementDistance ? `${measurementDistance.toFixed(3)} m measured` : measurementPoints.length ? 'Select end point' : 'Select start point'}</span>
          </div>
        )}
        <div className="view-status">
          <span><Crosshair size={13} /> 12.8 FPS</span>
          <span>{pointCount.toLocaleString()} pts</span>
        </div>
      </section>

      <aside className="right-panel">
        <div className="inspector-tabs"><button className="active">INSPECTOR</button><button>PROPERTIES</button></div>
        <div className="selection-card">
          <span className="selection-label">SELECTION</span>
          {selectedPoint ? (
            <div>
              <strong>Point #{selectedPoint.index}</strong>
              <dl><dt>X</dt><dd>{selectedPoint.position.x.toFixed(3)} m</dd><dt>Y</dt><dd>{selectedPoint.position.y.toFixed(3)} m</dd><dt>Z</dt><dd>{selectedPoint.position.z.toFixed(3)} m</dd></dl>
            </div>
          ) : selectedObject ? (
            <div>
              <strong>{selectedObject}</strong>
              <dl><dt>Type</dt><dd>Mesh</dd><dt>Faces</dt><dd>32,108</dd><dt>Vertices</dt><dd>16,054</dd></dl>
            </div>
          ) : <p>Click a point or object to inspect it.</p>}
        </div>
        <div className="measurement-card">
          <div className="card-heading"><span>MEASUREMENTS</span><Ruler size={14} /></div>
          {measurementDistance ? (
            <div className="measurement-result"><span>Distance</span><strong>{measurementDistance.toFixed(3)} m</strong></div>
          ) : <p>No measurements</p>}
        </div>
        <div className="export-section">
          <button className="export-button" onClick={() => setShowExport((value) => !value)}>
            <Download size={16} /><span>Export selection</span><ChevronDown size={14} />
          </button>
          {showExport && (
            <div className="export-menu">
              <button onClick={() => exportScene('json', pointCount)}>JSON</button>
              <button onClick={() => exportScene('ply', pointCount)}>PLY point cloud</button>
              <button onClick={() => exportScene('csv', pointCount)}>CSV coordinates</button>
            </div>
          )}
        </div>
      </aside>
    </main>
  )
}

export default App
