"use strict";

const fs = require("fs");
const path = require("path");
const stripAnsi = require("strip-ansi");
const tmp = require("tmp");

const ace = require("../runAceCLI");
const pkg = require("@daisy/ace-meta/package");

// console.log(`##${stderr}##`);
// console.log(`##${stripAnsi(stderr)}##`);
// const map = {  // Special characters
//   '\\': '\\',
//   '\n': 'n',
//   '\r': 'r',
//   '\t': 't'
// };
// let str = stderr.replace(/[\\\n\r\t]/g, function(i) {
//     return '\\'+map[i];
// });
// str = str.replace(/[^ -~]/g, function(i){
//     return '\\u'+("000" + i.charCodeAt(0).toString(16)).slice(-4);
// });
// console.log(`##${str}##`);

const cleanupElectronJestStderr = (str, lineBreaks) => {
  let s = str;
  if (s) {
    // [4250:0124/120235.963909:ERROR:mach_port_rendezvous.cc(202)] mach_msg send: (ipc/send) invalid port right (0x1000000a)
    // [4252:0124/120235.964624:ERROR:child_thread_impl.cc(231)] Invalid PlatformChannel receive right
    // [20611:0404/150403.183018:ERROR:base/process/process_mac.cc:53] task_policy_set TASK_CATEGORY_POLICY: (os/kern) invalid argument (4)
    // [6386:1207/102547.659457:ERROR:base/process/process_mac.cc:90] task_policy_set TASK_SUPPRESSION_POLICY: (os/kern) invalid argument (4)
    // "[121927:1220/005804.356775:ERROR:base/files/file_path_watcher_inotify.cc:338] inotify_init() failed: Too many open files (24)  [121959:1220/005804.377008:ERROR:base/files/file_path_watcher_inotify.cc:338] inotify_init() failed: Too many open files (24)"
    s = s.replace(/^.+(mach_port_rendezvous|child_thread_impl|process_mac|node_bindings)\.cc.+$/gm, "");
    s = s.replace(/^.*Unable to revert mtime:.+$/gm, "");
    s = s.replace(/^.*task_policy_set.+$/gm, "");
    s = s.replace(/^.*inotify_init.+$/gm, "");
    s = s.replace(/^.*Fontconfig warning:.+$/gm, ""); // sudo fc-cache -f -v
    s = s.replace(/^.*NODE_OPTION.+$/gm, ""); // NODE_OPTIONS=--use-openssl-ca
    s = s.replace(/^.*Failed to connect to the bus.+$/gm, ""); // DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS yarn test-electron[-cli]
    if (lineBreaks) s = s.replace(/\n/gm, " ");
    s = s.trim();
  }
  return s;
};
const cleanupElectronJestStdout = (str) => {
  let s = str;
  if (s) {
    // s = s.replace(/^\n/gm, "");
    s = s.trim();
  }
  return s;
};

describe("Running the CLI", () => {
  test("with no input should fail", () => {
    const { stdout, stderr, status } = ace([]);
    expect(status).toBe(1);
    expect(cleanupElectronJestStderr(stderr)).toMatchSnapshot();
    expect(cleanupElectronJestStdout(stdout)).toMatchSnapshot();
  });

  test("with the -h option should print help", () => {
    const { stdout, stderr, status } = ace(["-h"]);
    expect(status).toBe(0);
    expect(cleanupElectronJestStderr(stderr, true)).toBe("");
    expect(cleanupElectronJestStdout(stdout)).toMatchSnapshot();
  });

  test("with the -v option should print the version number", () => {
    const { stdout, stderr, status } = ace(["-v"]);
    expect(status).toBe(0);
    expect(cleanupElectronJestStderr(stderr, true)).toBe("");
    expect(stdout.trim()).toBe(pkg.version);
  });

  test("with the --version option should print the version number", () => {
    const { stdout, stderr, status } = ace(["--version"]);
    expect(status).toBe(0);
    expect(cleanupElectronJestStderr(stderr, true)).toBe("");
    expect(stdout.trim()).toBe(pkg.version);
  });

  test("on a non-existant document should fail", () => {
    const { stdout, stderr, status } = ace(["unexisting.epub"]);
    expect(status).toBe(1);
    expect(stdout.trim()).toMatchSnapshot();
    expect(cleanupElectronJestStderr(stderr)).toMatchSnapshot();
  });

  test("with -o pointing to an existing directory should fail", () => {
    const { stdout, stderr, status } = ace(["-o", "report", "foo"], {
      cwd: path.resolve(__dirname, "../data"),
    });
    expect(status).toBe(1);
    expect(cleanupElectronJestStderr(stderr, true)).toBe("");
    expect(cleanupElectronJestStdout(stdout)).toMatchSnapshot();
  });

  test("with --silent and no --outdir should print the JSON report to standard output", () => {
    const { stdout, stderr, status } = ace(["-s", "base-epub-30"], {
      cwd: path.resolve(__dirname, "../data"),
    });
    expect(status).toBe(0);

    expect(cleanupElectronJestStderr(stderr, true)).toBe("");
    expect(() => JSON.parse(stdout)).not.toThrow(SyntaxError);
    const res = JSON.parse(stdout);
    expect(res).toMatchObject({ "@type": "earl:report" });
  });

  test("reports inline SVGs as inventory without copying them as images", () => {
    const dir = tmp.dirSync({ prefix: "ace_inline_svg_", unsafeCleanup: true });
    const run = (name, flags) => {
      const out = path.join(dir.name, name);
      const { status } = ace(["-s", "-l", "en", "-o", out, ...flags, "--", "feat-inline-svg-image"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      expect(status).toBe(0);
      return {
        out,
        json: JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")),
        html: fs.readFileSync(path.join(out, "report.html"), "utf8"),
      };
    };
    try {
      const media = run("media", []);
      const images = media.json.data["inline-svg-images"];
      expect(media.json.data.images).toHaveLength(8);
      expect(images).toMatchObject([
        {
          name: "Elevation < 1 m & coastal areas",
          role: "img",
          describedby: "Island outline",
          figcaption: "Figure 1: elevation < 2 m & coastal waters",
        },
        { name: "Reading volume" },
        { name: "Chapter progress", role: "img" },
        { role: "img" },
        { name: "Layout-dependent image", role: "img" },
        { name: "Inert vector image", role: "img" },
        { name: "Summary image", role: "img" },
        { name: "Collapsed vector image", role: "img" },
        { name: "Expanded vector image", role: "img" },
        { name: "Searchable vector image", role: "img" },
        { name: "Taiwan’s terrain", role: "img" },
        { name: "Taiwan’s terrain", role: "img" },
      ]);
      expect(images[3]).not.toHaveProperty("name");
      expect(decodeURIComponent(images[0].location)).toMatch(/^Taiwan’s-maps\.xhtml#epubcfi\(.*\[map\]\)$/);
      images.forEach((image) => {
        expect(image).not.toHaveProperty("src");
        expect(image).not.toHaveProperty("html");
      });
      expect(fs.readdirSync(path.join(media.out, "data", "EPUB")).sort()).toEqual(["glyph.svg", "pixel.png"]);
      expect(media.html.match(/Inline SVG \(no preview\)/g)).toHaveLength(12);
      expect(media.html).toContain("Elevation &lt; 1 m &amp; coastal areas");
      expect(media.html).toContain("Figure 1: elevation &lt; 2 m &amp; coastal waters");
      expect(media.html).not.toContain("data/undefined");

      const noMedia = run("no-media", ["--doNotReportMedia"]);
      expect(noMedia.json.data).not.toHaveProperty("images");
      expect(noMedia.json.data).not.toHaveProperty("inline-svg-images");
      expect(noMedia.html).not.toContain('id="image-table"');
      expect(noMedia.json.assertions).toEqual(media.json.assertions);
    } finally {
      dir.removeCallback();
    }
  }, 30000);

  describe("with a valid input", () => {
    test("raises no log warnings", () => {
      const { stdout, stderr, status } = ace(["base-epub-30"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      const log = stripAnsi(stdout);
      expect(/^warn:/m.test(log)).toBe(false);

      expect(status).toBe(0);
    });
    test('prints the "Done" info', () => {
      const { stdout, stderr, status } = ace(["base-epub-30"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      const log = stripAnsi(stdout);
      expect(/^info:\s+Done/m.test(log)).toBe(true);

      expect(status).toBe(0);
    });
  });

  describe("raises a warning", () => {
    test("when the EPUB Content Docs have unusual extensions", () => {
      const { stdout, stderr, status } = ace(["issue-122"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      const log = stripAnsi(stdout);

      // The Electron-based Axe runner handles .xml files just fine
      const condition = process.env.AXE_ELECTRON_RUNNER
        ? true
        : /^warn:\s+Copying document with extension/m.test(log);
      expect(condition).toBe(true);

      expect(status).toBe(0);
    });

    test("when the EPUB contains SVG Content Documents", () => {
      const { stdout, stderr, status } = ace(["feat-svg"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      const log = stripAnsi(stdout);
      expect(/^warn:\s+The SVG Content Documents in this EPUB will be ignored\./m.test(log)).toBe(
        true,
      );

      expect(status).toBe(0);
    });
  });

  describe("does not raise a warning", () => {
    test("when a named character reference is used in XHTML", () => {
      const { stdout, stderr, status } = ace(["issue-182"], {
        cwd: path.resolve(__dirname, "../data"),
      });
      const log = stripAnsi(stdout);
      expect(/^warn:\s+\[xmldom error\]	entity not found/m.test(log)).toBe(false);

      expect(status).toBe(0);
    });
  });

  test("without return-2-on-validation-error set to true should exit with return code 0", () => {
    const { stdout, stderr, status } = ace(["has-violations"], {
      cwd: path.resolve(__dirname, "../data"),
    });
    expect(status).toBe(0);
  });
  test("with return-2-on-validation-error alias set to true should exit with return code 2", () => {
    const { stdout, stderr, status } = ace(["-E", "has-violations"], {
      cwd: path.resolve(__dirname, "../data"),
    });
    expect(status).toBe(2);
  });
  test("with return-2-on-validation-error set to true should exit with return code 2", () => {
    const { stdout, stderr, status } = ace(["--exiterror2", "has-violations"], {
      cwd: path.resolve(__dirname, "../data"),
    });
    expect(status).toBe(2);
  });
});
