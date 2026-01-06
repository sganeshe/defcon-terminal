const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data', 'intel_feed.json');

app.use(cors());
app.use(express.static('public')); // Serve the frontend

function runIntelEngine() {
    console.log(`\n>>> [NODE ${new Date().toLocaleTimeString()}] Triggering Python Intelligence Engine...`);
    
    const pythonProcess = spawn('python', ['engine/intel_engine.py']);

    pythonProcess.stdout.on('data', (data) => {
        console.log(`[PYTHON] ${data.toString().trim()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
        console.error(`[PYTHON ERROR] ${data}`);
    });

    pythonProcess.on('close', (code) => {
        if (code === 0) console.log(">>> [NODE] Intel Update Successful.");
        else console.log(`>>> [NODE] Intel Update Failed (Exit Code: ${code})`);
    });
}

app.get('/api/intel', (req, res) => {
    fs.readFile(DATA_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.json([]); 
        }
        try {
            res.json(JSON.parse(data));
        } catch (e) {
            res.json([]);
        }
    });
});

app.listen(PORT, () => {
    console.log(`>>> [NODE] DEFCON SERVER ONLINE ON PORT ${PORT}`);
    
    runIntelEngine();

    setInterval(runIntelEngine, 900000);
});