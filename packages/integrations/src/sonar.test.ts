import { it, expect, vi } from "vitest"
import axios from "axios"
import { SonarQubeClient } from "./index"
it("normalizes Sonar Cloud conditions and fails closed on missing gates", async () => {
  const get = vi.spyOn(axios, "get")
  const client = new SonarQubeClient({
    apiToken: "fixture",
    projectKey: "sample",
  })
  try {
    for (const [status, expected] of [
      ["OK", "PASS"],
      ["ERROR", "FAIL"],
      ["NONE", "ERROR"],
    ]) {
      get.mockResolvedValueOnce({
        data: { projectStatus: { status, conditions: [] } },
      })
      expect((await client.getQualityGateResult()).status).toBe(expected)
    }
    get.mockResolvedValueOnce({
      data: {
        projectStatus: {
          status: "ERROR",
          conditions: [
            {
              metricKey: "coverage",
              comparator: "LT",
              errorThreshold: "80",
              actualValue: "42",
              status: "ERROR",
            },
          ],
        },
      },
    })
    expect(await client.getQualityGateResult()).toMatchObject({
      conditionsNotMet: ["coverage"],
      conditions: [{ operator: "<", actual: 42 }],
    })
  } finally {
    get.mockRestore()
  }
})
