// Sample data for ?mock=1 (fictional people, @example.com, nothing written anywhere). Times are offsets from now in minutes.
// Used by team.client.js for ?mock=1 only.
export default {
  "me": {
    "uid": "mock-admin",
    "name": "Kavya Rao",
    "admin": true
  },
  "operatorMe": {
    "uid": "mock-op",
    "name": "Ravi Menon",
    "admin": false,
    "powers": {
      "cohort-2": [
        "inviteOperators",
        "review",
        "decide",
        "people",
        "groups",
        "sessions",
        "attendance",
        "emails"
      ]
    }
  },
  "cohorts": [
    {
      "id": "cohort-1",
      "name": "Cohort 1",
      "open": false
    },
    {
      "id": "cohort-2",
      "name": "Cohort 2",
      "open": true
    },
    {
      "id": "cohort-3",
      "name": "Cohort 3",
      "open": true
    }
  ],
  "operators": [
    {
      "uid": "mock-neha",
      "name": "Neha Kapoor",
      "email": "neha@example.com",
      "addedBy": "Kavya Rao",
      "twoStep": "secondFactor",
      "lastActiveMin": -95,
      "powers": {
        "*": [
          "docs"
        ],
        "cohort-2": [
          "review",
          "decide",
          "people",
          "groups",
          "sessions",
          "attendance",
          "emails",
          "automations",
          "approve",
          "certificates",
          "feedback",
          "reports"
        ]
      },
      "grants": {
        "cohort-2~review": {
          "mine": false
        },
        "cohort-2~people": {
          "mine": true
        }
      }
    },
    {
      "uid": "mock-arjun",
      "name": "Arjun Das",
      "email": "arjun@example.com",
      "addedBy": "Kavya Rao",
      "twoStep": "none",
      "lastActiveMin": -2880,
      "powers": {
        "cohort-2": [
          "review"
        ],
        "cohort-3": [
          "review"
        ]
      },
      "grants": {
        "cohort-2~review": {
          "mine": true
        }
      }
    },
    {
      "uid": "mock-meera",
      "name": "Meera Shah",
      "email": "meera@example.com",
      "addedBy": "Kavya Rao",
      "twoStep": "secondFactor",
      "lastActiveMin": -20160,
      "powers": {
        "cohort-3": [
          "settings",
          "docs"
        ]
      },
      "grants": {}
    }
  ]
};
