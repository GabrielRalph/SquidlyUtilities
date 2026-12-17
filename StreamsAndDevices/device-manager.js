import { EventManager } from "../event-manager.js";


/**
 * @typedef {Object} DeviceState
 * @property {boolean} permission
 * @property {MediaDeviceInfo } devices
 */
const EVENT_TARGET = new EventManager();
const DEVICES = {
    audioinput: {
        permission: false,
        devices: []
    },
    audiooutput: {
        permission: false,
        devices: []
    },
    videoinput: {
        permission: false,
        devices: []
    }
}

let INITIALISED = false;

function filterDevices(devices) {
    console.log("plain", devices)
    // Get devices with default as their deviceId
    let defaults = devices.filter(d => d.deviceId === "default");

    // Get devices that are not default
    let normal = devices.filter(d => d.deviceId !== "default").map(d => {
        const {groupId, deviceId, label, kind} = d;
        let isDefault = defaults.some(d2 => d2.kind === kind && d2.groupId === groupId);
        d.isDefault = isDefault;
        return d;
    })

    // If any devices are default but do not have a matching device
    // for which has a unique deviceId, then add them to the normal devices
    // hopefully their will be none.
    let uniqueDefaults = defaults.filter(d => {
        return !normal.some(n => n.kind === d.kind && n.groupId === d.groupId);
    }).map(d => {
        d.isDefault = true;
        return d;
    });

    return [...uniqueDefaults, ...normal].filter(d => d.deviceId != "" && d.groupId != "");
}

function change(kind, state) {
    EVENT_TARGET.dispatchEvent(new Event("change"))
}

async function onDevicesChanged() {
    console.log("devices changed")
    const devices = await navigator.mediaDevices.enumerateDevices();
    
    for (let kind in DEVICES) 
        DEVICES[kind].devices = []

    filterDevices(devices).forEach(d => 
        DEVICES[d.kind] && DEVICES[d.kind].devices.push(d)
    )


    for (let kind in DEVICES) {
        if (DEVICES[kind].devices.length == 1) 
            DEVICES[kind].devices[0].isDefault = true;
    }
    change();
}

/**
 * 
 * @returns {}
 */
function getState() {
    return Object.fromEntries(
        Object.entries(DEVICES).map(([k, v]) => [k, {
            permission: v.permission,
            devices: [...v.devices]
        }])
    )
}

function onChange(cb) {
    if (cb instanceof Function) {
        if (INITIALISED) cb(new Event("change"))
        EVENT_TARGET.addEventListener("change", cb)
    }
}

function formatName(d) {
    let str = d.label || d.deviceId;
    let bracket_text = str.match(/\((.*)\)/)?.[1]
    str = str.replace(`(${bracket_text})`, "")
    return [str.trim(), bracket_text];
}


(async () => {
    let [audio, video] = await Promise.all([
        navigator.permissions.query({name: "microphone"}),
        navigator.permissions.query({name: "camera"})
    ]);

    DEVICES.audioinput.permission = audio.state === "granted";
    DEVICES.videoinput.permission = video.state === "granted";
    DEVICES.audiooutput.permission = audio.state === "granted";

    audio.addEventListener("change", () => {
        console.log("audio change")
        DEVICES.audioinput.permission = audio.state === "granted";
        DEVICES.audiooutput.permission = audio.state === "granted";
        onDevicesChanged();
    });

    video.addEventListener("change", () => {
        console.log("video change")
        DEVICES.videoinput.permission = video.state === "granted";

        onDevicesChanged();
    });


    navigator.mediaDevices.addEventListener("devicechange", onDevicesChanged);
    
    await onDevicesChanged()

    INITIALISED = true;
})()

export { getState, onChange, formatName}