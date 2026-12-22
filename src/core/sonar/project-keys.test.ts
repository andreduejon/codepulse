import { describe, expect, test } from "bun:test";
import { ON_THE_SERVER } from "../settings/suggestions";
import type { TokenPort } from "../token";
import type { SonarSettings } from "./definition";
import { IN_THIS_REPOSITORY, sonarKeysIn, sonarProjectLookup } from "./project-keys";

describe("sonarKeysIn", () => {
  test("each way a key is written, each key once, the files' order", () => {
    const keys = sonarKeysIn([
      { name: "sonar-project.properties", text: "sonar.projectName=Shop\nsonar.projectKey = shop-api\n" },
      { name: "pom.xml", text: "<properties>\n  <sonar.projectKey>shop-api</sonar.projectKey>\n</properties>" },
      {
        name: "build.gradle",
        text: 'sonar {\n  properties {\n    property("sonar.projectKey", "shop-gradle")\n  }\n}',
      },
      { name: "build.gradle.kts", text: "property 'sonar.projectKey', 'shop-kts'" },
      {
        name: "Jenkinsfile",
        text: "sh 'mvn sonar:sonar -Dsonar.projectKey=shop-cli'\nscanSonar(projectKey: 'shop-step')",
      },
    ]);
    expect(keys.map(key => key.value)).toEqual(["shop-api", "shop-gradle", "shop-kts", "shop-cli", "shop-step"]);
    expect(keys[0]).toEqual({
      value: "shop-api",
      group: IN_THIS_REPOSITORY,
      about: "Written in sonar-project.properties.",
    });
  });
  test("a key set from a variable is left out", () => {
    expect(sonarKeysIn([{ name: "Jenkinsfile", text: "-Dsonar.projectKey=$APP_ID-backend" }])).toEqual([]);
  });
  test("what is commented out, a variable, an empty key and what ends a statement are no keys", () => {
    const keys = sonarKeysIn([
      { name: "sonar-project.properties", text: "# sonar.projectKey=old\nsonar.projectKey=\nsonar.projectName=Shop\n" },
      {
        name: "pom.xml",
        text: "<!-- <sonar.projectKey>commented</sonar.projectKey> -->\n<sonar.projectKey>shop</sonar.projectKey> <!-- x -->",
      },
      {
        name: "build.gradle",
        text: 'property("sonar.projectKey", project.name)\n// property("sonar.projectKey", "gone")',
      },
      { name: "Jenkinsfile", text: "scan(projectKey: env.APP_ID)\nsh 'mvn -Dsonar.projectKey=shop-cli;'" },
    ]);
    expect(keys.map(key => key.value)).toEqual(["shop", "shop-cli"]);
  });
  test("a block or trailing comment is left out, a glob or an address is not taken for one", () => {
    const keys = sonarKeysIn([
      {
        name: "sonar-project.properties",
        text: "sonar.exclusions=**/*.spec.ts\nsonar.projectKey=shop\nsonar.coverage.exclusions=src/**/gen/**\n",
      },
      {
        name: "build.gradle",
        text: [
          '/* property("sonar.projectKey", "old") */',
          'property("sonar.projectKey", "active") // property("sonar.projectKey", "stopped")',
          "/*",
          "scan(projectKey: 'disabled')",
          "*/",
          'property("sonar.exclusions", "**/*.java")',
          'property("sonar.host.url", "https://sonar.example.com")',
        ].join("\n"),
      },
      { name: "Jenkinsfile", text: "bat 'mvn -Dsonar.projectKey=%KEY%'" },
    ]);
    expect(keys.map(key => key.value)).toEqual(["shop", "active"]);
  });
  test("an escaped properties key is read as the scanner reads it", () => {
    const keys = sonarKeysIn([
      { name: "sonar-project.properties", text: "sonar.projectKey=demo\\:shop\r\nsonar.projectName=Shop\r\n" },
    ]);
    expect(keys.map(key => key.value)).toEqual(["demo:shop"]);
    expect(sonarKeysIn([{ name: "sonar-project.properties", text: "sonar.projectKey=shop\\u002dapi" }])[0]?.value).toBe(
      "shop-api",
    );
  });
  test("a shell line commented out in the pipeline is no key", () => {
    const text =
      "sh '''\n  # mvn sonar:sonar -Dsonar.projectKey=retired\n  mvn sonar:sonar -Dsonar.projectKey=shop\n'''";
    expect(sonarKeysIn([{ name: "Jenkinsfile", text }]).map(key => key.value)).toEqual(["shop"]);
  });
});

describe("sonarProjectLookup", () => {
  const settings = (url: string) =>
    ({ enabled: true, url, tokenEnvVar: "SONAR_TOKEN", projects: [] }) as unknown as SonarSettings;
  const repo = { path: "/code/shop", remoteUrl: "", group: "", name: "shop" };
  const tokens = {
    isSet: () => true,
    get: async () => "t",
    failure: () => null,
    retry: () => {},
    refused: () => {},
  } as unknown as TokenPort;
  const keyFiles = () => [{ name: "sonar-project.properties", text: "sonar.projectKey=shop" }];

  test("the files' keys, then the server's projects holding the repository's name, a key in both once", async () => {
    const searched: string[] = [];
    const api = {
      searchProjects: async (_server: string, _token: string, text: string) => {
        searched.push(text);
        return [
          { key: "shop", name: "Shop" },
          { key: "shop-web", name: "Shop web" },
        ];
      },
    } as unknown as Parameters<typeof sonarProjectLookup>[0]["api"];
    const result = await sonarProjectLookup(
      { api, token: tokens, keyFiles },
      settings("https://sonar.example.com"),
      repo,
    ).load();
    expect(searched).toEqual(["shop"]);
    expect(result.suggestions.map(s => [s.group, s.value])).toEqual([
      [IN_THIS_REPOSITORY, "shop"],
      [ON_THE_SERVER, "shop-web"],
    ]);
  });
  test("without a server, the files' keys alone; a failed search keeps them and says why", async () => {
    const api = {
      searchProjects: async () => {
        throw new Error("Sonar refused the token. Live data unavailable. Reload to retry.");
      },
    } as unknown as Parameters<typeof sonarProjectLookup>[0]["api"];
    expect(
      (await sonarProjectLookup({ api, token: tokens, keyFiles }, settings(""), repo).load()).suggestions,
    ).toHaveLength(1);
    expect(
      await sonarProjectLookup({ api, token: tokens, keyFiles }, settings("https://sonar.example.com"), repo).load(),
    ).toEqual({
      suggestions: [{ value: "shop", group: IN_THIS_REPOSITORY, about: "Written in sonar-project.properties." }],
      failed: "Sonar refused the token.",
    });
  });
});
