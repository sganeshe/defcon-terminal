// --- 1. SETUP & SCENE ---
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x000000, 0.02);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const DEFAULT_CAM_Z = 17;
camera.position.z = DEFAULT_CAM_Z;

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
document.getElementById('canvas-container').appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.8;

let interactionTimeout;
const IDLE_DELAY = 4000;
controls.addEventListener('start', () => { clearTimeout(interactionTimeout); controls.autoRotate = false; updateRotBtn(); });
controls.addEventListener('end', () => {
    if (!LOCKED_TARGET) {
        clearTimeout(interactionTimeout);
        interactionTimeout = setTimeout(() => { controls.autoRotate = true; updateRotBtn(); }, IDLE_DELAY);
    }
});

// --- 2. GLOBE ---
const globeGroup = new THREE.Group();
scene.add(globeGroup);
const markersGroup = new THREE.Group();
globeGroup.add(markersGroup);
const ghostGroup = new THREE.Group();
globeGroup.add(ghostGroup);

const globeRadius = 9;
const earth = new THREE.Mesh(new THREE.IcosahedronGeometry(globeRadius, 2), new THREE.MeshBasicMaterial({ color: 0x006600, wireframe: true, transparent: true, opacity: 0.15 }));
globeGroup.add(earth);
globeGroup.add(new THREE.Mesh(new THREE.IcosahedronGeometry(globeRadius - 0.1, 2), new THREE.MeshBasicMaterial({ color: 0x000000 })));

// --- 3. TARGET RETICLE ---
const reticleGroup = new THREE.Group();
scene.add(reticleGroup);
reticleGroup.visible = false;
const ringGeo = new THREE.RingGeometry(0.3, 0.35, 32);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x00ffff, side: THREE.DoubleSide });
const reticleRing = new THREE.Mesh(ringGeo, ringMat);
reticleRing.lookAt(new THREE.Vector3(0, 1, 0)); 
reticleGroup.add(reticleRing);
const bracketGeo = new THREE.RingGeometry(0.5, 0.55, 4, 1, 0, Math.PI/2);
const bracketMat = new THREE.MeshBasicMaterial({ color: 0x00ffff, side: THREE.DoubleSide });
const bracket1 = new THREE.Mesh(bracketGeo, bracketMat);
const bracket2 = new THREE.Mesh(bracketGeo, bracketMat);
bracket2.rotation.z = Math.PI;
reticleGroup.add(bracket1);
reticleGroup.add(bracket2);

// --- 4. STATE VARIABLES ---
let fetchInterval = null;
let INTERSECTED;
let LOCKED_TARGET;
let currentFilter = "";
let targetDatabase = {};

const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

// --- 5. UTILS ---
function latLonToVector3(lat, lon, radius) {
    const phi = (90 - lat) * (Math.PI / 180);
    const theta = (lon + 180) * (Math.PI / 180);
    const x = -(radius * Math.sin(phi) * Math.cos(theta));
    const z = (radius * Math.sin(phi) * Math.sin(theta));
    const y = (radius * Math.cos(phi));
    return new THREE.Vector3(x, y, z);
}

function getRegionName(lat, lon) {
    if (lat > 15 && lon > -130 && lon < -60) return "NORTH AMERICA";
    if (lat < 15 && lat > -60 && lon > -90 && lon < -30) return "SOUTH AMERICA";
    if (lat > 35 && lon > -10 && lon < 40) return "EUROPE";
    if (lat < 35 && lat > -35 && lon > -20 && lon < 50) return "AFRICA";
    if (lat > 10 && lon > 60 && lon < 150) return "ASIA PACIFIC";
    if (lat < -10 && lon > 110 && lon < 180) return "OCEANIA";
    return "UNKNOWN SECTOR";
}

function updatePanel(name, lat, lon, isLive) {
    const panel = document.getElementById('analysis-panel');
    panel.classList.add('visible');
    
    const dbEntry = targetDatabase[name];
    
    document.getElementById('an-id').innerText = "DB-" + Math.abs(name.hashCode() % 10000);
    document.getElementById('an-loc').innerText = name;
    document.getElementById('an-coords').innerText = `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    
    const statusEl = document.getElementById('an-status');
    statusEl.innerText = isLive ? "ONLINE / ACTIVE" : "OFFLINE / ARCHIVED";
    statusEl.style.color = isLive ? "#ff3333" : "#888";

    const historyList = document.getElementById('an-history');
    historyList.innerHTML = '';
    
    if(dbEntry && dbEntry.history) {
        dbEntry.history.slice(-4).reverse().forEach(h => {
            const li = document.createElement('li');
            li.innerHTML = `<span style="color:#aaa">${h.time}</span> >> LVL: <span style="color:${h.color}">${h.val}</span>`;
            historyList.appendChild(li);
        });
    }
}

String.prototype.hashCode = function() {
  var hash = 0, i, chr;
  if (this.length === 0) return hash;
  for (i = 0; i < this.length; i++) {
    chr   = this.charCodeAt(i);
    hash  = ((hash << 5) - hash) + chr;
    hash |= 0;
  }
  return hash;
};

// --- 6. FOCUS LOGIC ---
function flyCameraTo(newPos, newTarget, duration = 1200) {
    new TWEEN.Tween(camera.position).to({ x: newPos.x, y: newPos.y, z: newPos.z }, duration).easing(TWEEN.Easing.Cubic.Out).start();
    new TWEEN.Tween(controls.target).to({ x: newTarget.x, y: newTarget.y, z: newTarget.z }, duration).easing(TWEEN.Easing.Cubic.Out).start();
}

window.focusTarget = function(lat, lon, name, isLive, targetGroup) {
    clearTimeout(interactionTimeout);
    controls.autoRotate = false;
    updateRotBtn();
    
    if(LOCKED_TARGET && LOCKED_TARGET !== targetGroup) resetColor(LOCKED_TARGET);
    LOCKED_TARGET = targetGroup;
    
    if(LOCKED_TARGET) {
        const highlightColor = isLive ? 0x00ffff : 0xaaaaaa;
        LOCKED_TARGET.children.forEach(c => c.material.color.setHex(highlightColor));
        reticleGroup.visible = true;
        reticleRing.material.color.setHex(highlightColor);
        const targetPos = latLonToVector3(lat, lon, globeRadius);
        reticleGroup.position.copy(targetPos.clone().multiplyScalar(1.02)); 
        reticleGroup.lookAt(targetPos.clone().add(targetPos.clone().normalize())); 
        flyCameraTo(targetPos.clone().multiplyScalar(1.8), targetPos);
        updatePanel(name, lat, lon, isLive);
    }
}

window.resetSystem = function() {
    if(LOCKED_TARGET) { resetColor(LOCKED_TARGET); LOCKED_TARGET = null; }
    reticleGroup.visible = false;
    ghostGroup.clear();
    flyCameraTo(new THREE.Vector3(0, 0, DEFAULT_CAM_Z), new THREE.Vector3(0, 0, 0));
    controls.autoRotate = true; updateRotBtn();
    document.getElementById('analysis-panel').classList.remove('visible');
}

function resetColor(group) {
    if(!group || !group.children) return; 
    if (group.parent === ghostGroup) {
         group.children.forEach(c => c.material.color.setHex(0x555555));
    } else {
        const color = group.userData.isCritical ? 0xff0000 : 0xffaa00;
        group.children.forEach(c => c.material.color.setHex(color));
    }
}

window.toggleRotation = function() { controls.autoRotate = !controls.autoRotate; updateRotBtn(); }
function updateRotBtn() {
    const btn = document.getElementById('rot-btn');
    if(controls.autoRotate) { btn.innerText = "[ STOP ROTATION ]"; btn.classList.remove('paused'); } 
    else { btn.innerText = ">> RESUME SCAN <<"; btn.classList.add('paused'); }
}

// --- 7. DATABASE & RENDER LOGIC ---
function updateDatabase(data) {
    const nowStr = new Date().toLocaleTimeString('en-GB');
    
    data.forEach(d => {
        let name = `${d.Lat||''} ${d.Lon||''}`.trim();
        if(name.length < 2) name = "UNKNOWN";
        let lat = parseFloat(d.Location); if(isNaN(lat)) lat = parseFloat(d.Lat);
        let lon = parseFloat(d.Intensity); if(isNaN(lon)) lon = parseFloat(d.Lon);
        if(isNaN(lat)) return;
        
        const intensity = (Math.random() * 8 + 2).toFixed(1); 
        
        if(!targetDatabase[name]) {
            targetDatabase[name] = { lat, lon, firstSeen: nowStr, history: [] };
        }
        const entry = targetDatabase[name];
        if (entry.history.length === 0 || entry.history[entry.history.length-1].time !== nowStr) {
            entry.history.push({ time: nowStr, val: intensity, color: intensity > 7 ? '#ff3333' : '#ffaa00' });
            if(entry.history.length > 20) entry.history.shift();
        }
    });

    const dbList = document.getElementById('db-list');
    dbList.innerHTML = '';
    
    Object.keys(targetDatabase).forEach(name => {
        const entry = targetDatabase[name];
        const isLive = markersGroup.children.some(m => m.userData.name === name);
        
        const li = document.createElement('li');
        li.style.borderLeft = isLive ? "3px solid #00ff41" : "3px solid #555";
        li.style.color = isLive ? "#00ff41" : "#888";
        li.innerHTML = `${name} <span style="font-size:9px; float:right; margin-top:2px;">${getRegionName(entry.lat, entry.lon).substring(0,3)}</span>`;
        
        li.onclick = () => {
            const liveMarker = markersGroup.children.find(m => m.userData.name === name);
            if(liveMarker) focusTarget(entry.lat, entry.lon, name, true, liveMarker);
            else {
                ghostGroup.clear();
                const ghost = createGhostStack(entry.lat, entry.lon);
                focusTarget(entry.lat, entry.lon, name, false, ghost);
            }
        };
        dbList.appendChild(li);
    });
}

function renderData(data) {
    document.getElementById('count').innerText = data.length;
    const loadPercentage = Math.min((data.length / 150) * 100, 99.9);
    document.getElementById('max-intensity').innerText = loadPercentage.toFixed(1) + "%";
    
    if(!LOCKED_TARGET) {
        markersGroup.clear();
        document.getElementById('log-list').innerHTML = '';
    } else { return; }

    const logList = document.getElementById('log-list');
    
    data.forEach((d) => {
        let lat = parseFloat(d.Location); if(isNaN(lat)) lat = parseFloat(d.Lat);
        let lon = parseFloat(d.Intensity); if(isNaN(lon)) lon = parseFloat(d.Lon);
        let name = `${d.Lat||''} ${d.Lon||''}`.trim();
        if(name.length < 2) name = "UNKNOWN";
        if(isNaN(lat)) return;

        if(currentFilter && !name.includes(currentFilter)) return;

        const intensity = Math.random() * 8 + 2;
        const isCritical = intensity > 7;

        const group3d = createVoxelStack(lat, lon, name, intensity, isCritical);

        if(logList.children.length < 50) {
            const li = document.createElement('li');
            const region = getRegionName(lat, lon).substring(0, 3); 
            li.innerHTML = `<span style="color:#666">[${region}]</span> ${name}`;
            li.onclick = () => focusTarget(lat, lon, name, true, group3d);
            logList.appendChild(li);
        }
    });
}

function createVoxelStack(lat, lon, name, intensity, isCritical) {
    const color = isCritical ? 0xff0000 : 0xffaa00;
    const boxSize = isCritical ? 0.14 : 0.1; 
    const boxGeo = new THREE.BoxGeometry(boxSize, boxSize, boxSize);
    const mat = new THREE.MeshBasicMaterial({ color: color });
    const pos = latLonToVector3(lat, lon, globeRadius);
    const stackGroup = new THREE.Group();
    stackGroup.userData = { name, lat, lon, intensity: intensity.toFixed(1), isCritical, isLocked: false };
    const height = Math.ceil(intensity / 2);
    for(let i=0; i<height; i++) {
        const voxel = new THREE.Mesh(boxGeo, mat.clone());
        voxel.position.copy(pos); voxel.scale.set(0, 0, 0); 
        const finalAltitude = 1 + (i * 0.025);
        voxel.userData.finalPos = pos.clone().multiplyScalar(finalAltitude);
        voxel.lookAt(scene.position);
        stackGroup.add(voxel);
        new TWEEN.Tween(voxel.scale).to({ x: 1, y: 1, z: 1 }, 1000 + (i * 100)).easing(TWEEN.Easing.Elastic.Out).start();
        new TWEEN.Tween(voxel.position).to({ x: voxel.userData.finalPos.x, y: voxel.userData.finalPos.y, z: voxel.userData.finalPos.z }, 1000 + (i * 100)).easing(TWEEN.Easing.Elastic.Out).start();
    }
    markersGroup.add(stackGroup);
    return stackGroup;
}

function createGhostStack(lat, lon) {
    const boxGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const mat = new THREE.MeshBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.6 }); 
    const pos = latLonToVector3(lat, lon, globeRadius);
    const stackGroup = new THREE.Group();
    for(let i=0; i<3; i++) {
        const voxel = new THREE.Mesh(boxGeo, mat);
        voxel.position.copy(pos); voxel.position.multiplyScalar(1 + (i * 0.03)); voxel.lookAt(scene.position);
        stackGroup.add(voxel);
    }
    ghostGroup.add(stackGroup);
    return stackGroup;
}

// --- 8. FETCH & INIT ---
function mulberry32(a) { return function() { var t = a += 0x6D2B79F5; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } }
function generateHistoricalData(timestamp) {
    const seed = Math.floor(timestamp / 100000); const random = mulberry32(seed); const count = Math.floor(random() * 50) + 20; 
    let fakeData = []; for(let i=0; i<count; i++) fakeData.push({ Location: (random() * 160 - 80).toFixed(4), Intensity: (random() * 360 - 180).toFixed(4), Lat: "SIM", Lon: "TGT-" + i });
    return fakeData;
}

async function fetchData() {
    try {
        const res = await fetch('/api/intel');
        if(!res.ok) throw new Error("API Fail");
        const data = await res.json();
        
        document.getElementById('status').innerText = "ONLINE";
        document.getElementById('status').className = "value ok";
        updateDatabase(data);
        renderData(data);
        
    } catch (err) {
        document.getElementById('status').innerText = "SIMULATION";
        document.getElementById('status').className = "value warn";
        const fakeData = generateHistoricalData(Date.now());
        updateDatabase(fakeData);
        renderData(fakeData);
    }
}

const searchInput = document.getElementById('term-input');
const suggestionsBox = document.getElementById('term-suggestions');
searchInput.addEventListener('input', (e) => {
    const query = e.target.value.toUpperCase();
    currentFilter = query; 
    if(query.length > 0) {
        const dbKeys = Object.keys(targetDatabase);
        const matches = dbKeys.filter(k => k.includes(query));
        showSuggestions(matches);
    } else { suggestionsBox.style.display = 'none'; }
    markersGroup.children.forEach(grp => grp.visible = grp.userData.name.includes(query));
});

function showSuggestions(matches) {
    suggestionsBox.innerHTML = '';
    if(matches.length === 0) { suggestionsBox.style.display = 'none'; return; }
    matches.slice(0, 5).forEach(name => {
        const div = document.createElement('div');
        div.className = 'suggestion-item';
        div.innerText = name;
        div.onclick = () => {
            searchInput.value = name;
            suggestionsBox.style.display = 'none';
            currentFilter = name;
            markersGroup.children.forEach(grp => grp.visible = grp.userData.name.includes(name));
            const entry = targetDatabase[name];
            const liveMarker = markersGroup.children.find(m => m.userData.name === name);
            if(liveMarker) focusTarget(entry.lat, entry.lon, name, true, liveMarker);
            else {
                ghostGroup.clear();
                const ghost = createGhostStack(entry.lat, entry.lon);
                focusTarget(entry.lat, entry.lon, name, false, ghost);
            }
        };
        suggestionsBox.appendChild(div);
    });
    suggestionsBox.style.display = 'block';
}

window.addEventListener('keydown', (e) => { if (e.code === 'Space') toggleRotation(); if (e.code === 'Escape') resetSystem(); });
window.addEventListener('mousemove', (e) => { mouse.x = (e.clientX / window.innerWidth) * 2 - 1; mouse.y = -(e.clientY / window.innerHeight) * 2 + 1; });
window.addEventListener('click', (e) => {
    const sidebarLeft = document.querySelector('.sidebar.left');
    const sidebarRight = document.querySelector('.sidebar.right');
    if(sidebarLeft.contains(e.target) || sidebarRight.contains(e.target)) return;
    if(INTERSECTED) { 
        const isLive = (INTERSECTED.parent === markersGroup);
        const d = INTERSECTED.userData; focusTarget(d.lat, d.lon, d.name, isLive, INTERSECTED); 
    } 
    else { resetSystem(); }
});
window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); });

function animate() {
    requestAnimationFrame(animate);
    TWEEN.update();
    controls.update();
    if(reticleGroup.visible) { reticleRing.rotation.z -= 0.02; bracket1.rotation.z += 0.01; bracket2.rotation.z += 0.01; }
    raycaster.setFromCamera(mouse, camera);
    const objectsToTest = [...markersGroup.children, ...ghostGroup.children];
    const intersects = raycaster.intersectObjects(objectsToTest, true);
    if (intersects.length > 0) {
        const hitObj = intersects[0].object.parent; 
        if (hitObj.visible && hitObj && hitObj.userData.name && INTERSECTED !== hitObj) {
            if (INTERSECTED && INTERSECTED !== LOCKED_TARGET) resetColor(INTERSECTED);
            INTERSECTED = hitObj;
            if (INTERSECTED !== LOCKED_TARGET) {
                 const hoverColor = (INTERSECTED.parent === markersGroup) ? 0x00ffff : 0xcccccc;
                 INTERSECTED.children.forEach(c => c.material.color.setHex(hoverColor));
            }
            document.body.style.cursor = 'pointer';
        }
    } else {
        if (INTERSECTED && INTERSECTED !== LOCKED_TARGET) resetColor(INTERSECTED);
        INTERSECTED = null;
        document.body.style.cursor = 'default';
    }
    document.getElementById('clock').innerText = new Date().toLocaleTimeString('en-GB'); 
    renderer.render(scene, camera);
}

fetchData();
fetchInterval = setInterval(fetchData, 4000); 
animate();