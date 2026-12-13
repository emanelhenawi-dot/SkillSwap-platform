
import json
from typing import Any

FEATURES = {
    "video_summary",
    "flashcards",
    "learning_path",
    "knowledge_gap",
    "adaptive_quiz",
    "instructor_copilot",
    "content_review",
    "skill_match",
    "recommendations",
    "moderation",
}


def generate_feature(
    feature: str,
    payload: dict,
    language: str,
    llm_json
) -> dict:

    if feature not in FEATURES:
        raise ValueError("UNSUPPORTED_FEATURE")

    if not isinstance(payload, dict):
        raise ValueError("INVALID_PAYLOAD")

    if len(json.dumps(payload, ensure_ascii=False)) > 12000:
        raise ValueError("PAYLOAD_TOO_LARGE")

    lang = "Arabic" if language == "ar" else "English"

    prompts = {

        "video_summary": f"""
Create an educational video summary in {lang}.

Return JSON:
{{
  "title": "",
  "overview": "",
  "key_points": [],
  "important_terms": [
    {{"term": "", "meaning": ""}}
  ],
  "learning_objectives": [],
  "review_questions": []
}}

Use only the supplied transcript.
Do not invent information.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "flashcards": f"""
Create 10 useful educational flashcards in {lang}.

Return JSON:
{{
  "cards": [
    {{
      "front": "",
      "back": "",
      "difficulty": "easy"
    }}
  ]
}}

Each card must test one concept.
Answers must be supported by the source.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "learning_path": f"""
Create a personalized learning roadmap in {lang}.

Return JSON:
{{
  "goal": "",
  "starting_level": "beginner",
  "estimated_stages": [
    {{
      "title": "",
      "description": "",
      "topics": [],
      "completion_criteria": []
    }}
  ],
  "next_step": "",
  "recommendations": []
}}

Make the roadmap progressive and realistic.
Do not claim guaranteed completion times.

STUDENT DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "knowledge_gap": f"""
Analyze the student's learning assessment in {lang}.

Return JSON:
{{
  "strengths": [],
  "weak_topics": [
    {{
      "topic": "",
      "reason": "",
      "recommended_review": ""
    }}
  ],
  "priority_topics": [],
  "next_action": ""
}}

Use only the supplied assessment data.
Do not infer ability from insufficient evidence.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "adaptive_quiz": f"""
Create 5 practice questions in {lang}.

Return JSON:
{{
  "questions": [
    {{
      "question": "",
      "options": ["", "", "", ""],
      "correct_index": 0,
      "explanation": "",
      "topic": "",
      "difficulty": "easy"
    }}
  ]
}}

Exactly four options and one correct answer.
These are practice questions, not video checkpoints.
Use only the supplied learning material.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "instructor_copilot": f"""
Act as an educational content planning assistant.

Return JSON in {lang}:
{{
  "suggested_title": "",
  "description": "",
  "learning_objectives": [],
  "outline": [],
  "missing_topics": [],
  "improvement_suggestions": []
}}

Do not invent facts or claim the content is verified.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "content_review": f"""
Review this educational content in {lang}.

Return JSON:
{{
  "relevance": "high",
  "clarity": "good",
  "coverage": "partial",
  "possible_issues": [],
  "recommendations": [],
  "human_review_required": true
}}

Do not make final moderation or publication decisions.
Do not assume factual correctness without evidence.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "skill_match": f"""
Suggest compatible peer skill exchanges.

Return JSON:
{{
  "matches": [
    {{
      "candidate_id": "",
      "reason": "",
      "shared_interests": [],
      "match_score": 0
    }}
  ]
}}

Only use supplied candidate IDs and skills.
Do not use personal contact information.
Score is a suggestion, not a guarantee.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "recommendations": f"""
Recommend educational videos in {lang}.

Return JSON:
{{
  "recommendations": [
    {{
      "video_id": "",
      "reason": "",
      "learning_value": ""
    }}
  ]
}}

Only recommend IDs provided in the data.
Do not invent video IDs.

DATA:
{json.dumps(payload, ensure_ascii=False)}
""",

        "moderation": f"""
Review this educational content for platform safety.

Return JSON:
{{
  "risk_level": "low",
  "flags": [],
  "reason": "",
  "human_review_required": true
}}

Identify possible spam, harassment, personal data exposure,
or inappropriate educational content.
Do not make automatic account bans.

DATA:
{json.dumps(payload, ensure_ascii=False)}
"""
    }

    result = llm_json(prompts[feature])

    if not isinstance(result, dict):
        raise ValueError("INVALID_AI_RESPONSE")

    return result
