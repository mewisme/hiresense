--
-- PostgreSQL database dump
--


-- Dumped from database version 18.6 (Debian 18.6-1.pgdg13+2)
-- Dumped by pg_dump version 18.6 (Debian 18.6-1.pgdg13+2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

-- *not* creating schema, since initdb creates it


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS '';


--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: citext; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: unaccent; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;


--
-- Name: EXTENSION unaccent; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION unaccent IS 'text search dictionary that removes accents';


--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


--
-- Name: generate_public_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_public_id() RETURNS character varying
    LANGUAGE sql
    AS $$
  SELECT translate(encode(public.gen_random_bytes(9), 'base64'), '+/', '-_')::character varying(12);
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


--
-- Name: FUNCTION set_updated_at(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.set_updated_at() IS 'HireSense standard trigger function for mutable-row updated_at timestamps.';


--
-- Name: validate_application_match_run_refs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_application_match_run_refs() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  expected_resume_version_id bigint;
  expected_job_version_id bigint;
  actual_resume_version_id bigint;
BEGIN
  SELECT a.resume_version_id, a.job_version_id
  INTO expected_resume_version_id, expected_job_version_id
  FROM applications a
  WHERE a.id = NEW.application_id;

  SELECT rpr.resume_version_id
  INTO actual_resume_version_id
  FROM resume_parse_runs rpr
  WHERE rpr.id = NEW.resume_parse_run_id;

  IF expected_resume_version_id IS NULL THEN
    RAISE EXCEPTION 'application_id % does not exist', NEW.application_id;
  END IF;

  IF NEW.job_version_id <> expected_job_version_id THEN
    RAISE EXCEPTION
      'match job_version_id % differs from application job_version_id %',
      NEW.job_version_id,
      expected_job_version_id;
  END IF;

  IF actual_resume_version_id IS DISTINCT FROM expected_resume_version_id THEN
    RAISE EXCEPTION
      'resume_parse_run_id % does not belong to application resume_version_id %',
      NEW.resume_parse_run_id,
      expected_resume_version_id;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: validate_application_snapshot_refs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_application_snapshot_refs() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM job_versions jv
    WHERE jv.id = NEW.job_version_id
      AND jv.job_id = NEW.job_id
  ) THEN
    RAISE EXCEPTION
      'job_version_id % does not belong to job_id %',
      NEW.job_version_id,
      NEW.job_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM resume_versions rv
    JOIN resumes r ON r.id = rv.resume_id
    WHERE rv.id = NEW.resume_version_id
      AND r.candidate_profile_id = NEW.candidate_profile_id
  ) THEN
    RAISE EXCEPTION
      'resume_version_id % does not belong to candidate_profile_id %',
      NEW.resume_version_id,
      NEW.candidate_profile_id;
  END IF;

  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ai_pipeline_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_pipeline_versions (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    code text NOT NULL,
    pipeline_type text NOT NULL,
    semantic_version text NOT NULL,
    code_revision text,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT ai_pipeline_versions_type_chk CHECK ((pipeline_type = ANY (ARRAY['RESUME_PARSER'::text, 'JOB_PARSER'::text, 'MATCHING'::text, 'RECOMMENDATION'::text])))
);


--
-- Name: ai_pipeline_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.ai_pipeline_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.ai_pipeline_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: application_match_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.application_match_runs (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    application_id bigint NOT NULL,
    resume_parse_run_id bigint NOT NULL,
    job_version_id bigint NOT NULL,
    pipeline_version_id bigint NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    overall_score numeric(5,2),
    started_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    error_code text,
    error_message text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT application_match_runs_score_chk CHECK (((overall_score IS NULL) OR ((overall_score >= (0)::numeric) AND (overall_score <= (100)::numeric)))),
    CONSTRAINT application_match_runs_status_chk CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'SUCCEEDED'::text, 'FAILED'::text]))),
    CONSTRAINT application_match_runs_time_chk CHECK (((completed_at IS NULL) OR (started_at IS NULL) OR (completed_at >= started_at)))
);


--
-- Name: application_match_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.application_match_runs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.application_match_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: application_stage_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.application_stage_history (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    from_stage_id bigint,
    to_stage_id bigint NOT NULL,
    changed_by_user_id bigint,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: application_stage_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.application_stage_history ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.application_stage_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.applications (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    job_id bigint NOT NULL,
    job_version_id bigint NOT NULL,
    candidate_profile_id bigint NOT NULL,
    resume_version_id bigint NOT NULL,
    current_stage_id bigint NOT NULL,
    source text DEFAULT 'DIRECT'::text NOT NULL,
    cover_letter text,
    applied_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    withdrawn_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    current_match_run_id bigint,
    CONSTRAINT applications_source_chk CHECK ((source = ANY (ARRAY['DIRECT'::text, 'REFERRAL'::text, 'IMPORT'::text, 'OTHER'::text])))
);


--
-- Name: applications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.applications ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.applications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_events (
    id bigint NOT NULL,
    actor_user_id bigint,
    action character varying(128) NOT NULL,
    entity_type character varying(64),
    entity_id character varying(128),
    request_id character varying(128),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.audit_events ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    user_id bigint NOT NULL,
    refresh_token_hash text NOT NULL,
    device_name text,
    user_agent text,
    ip_address inet,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    last_used_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT auth_sessions_expiry_chk CHECK ((expires_at > created_at))
);


--
-- Name: auth_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_sessions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_tokens (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    token_type text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    consumed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT auth_tokens_expiry_chk CHECK ((expires_at > created_at)),
    CONSTRAINT auth_tokens_type_chk CHECK ((token_type = ANY (ARRAY['EMAIL_VERIFICATION'::text, 'PASSWORD_RESET'::text])))
);


--
-- Name: auth_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_tokens ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: candidate_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidate_profiles (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    user_id bigint NOT NULL,
    full_name text NOT NULL,
    phone text,
    headline text,
    summary text,
    city text,
    region text,
    country_code character(2),
    timezone text DEFAULT 'UTC'::text NOT NULL,
    experience_months_declared integer,
    portfolio_url text,
    github_url text,
    linkedin_url text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT candidate_profiles_country_code_chk CHECK (((country_code IS NULL) OR (country_code ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT candidate_profiles_experience_chk CHECK (((experience_months_declared IS NULL) OR (experience_months_declared >= 0)))
);


--
-- Name: candidate_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.candidate_profiles ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.candidate_profiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.companies (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    website_url text,
    company_size_min integer,
    company_size_max integer,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    created_by_user_id bigint NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    headquarters_address text,
    CONSTRAINT companies_size_chk CHECK (((company_size_min IS NULL) OR (company_size_max IS NULL) OR (company_size_max >= company_size_min))),
    CONSTRAINT companies_size_min_chk CHECK (((company_size_min IS NULL) OR (company_size_min >= 0))),
    CONSTRAINT companies_status_chk CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'SUSPENDED'::text, 'ARCHIVED'::text])))
);


--
-- Name: companies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.companies ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.companies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: company_industries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_industries (
    company_id bigint NOT NULL,
    industry_id bigint NOT NULL,
    ordinal integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: company_memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_memberships (
    id bigint NOT NULL,
    company_id bigint NOT NULL,
    user_id bigint NOT NULL,
    role text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    joined_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT company_memberships_role_chk CHECK ((role = ANY (ARRAY['OWNER'::text, 'ADMIN'::text, 'RECRUITER'::text, 'REVIEWER'::text]))),
    CONSTRAINT company_memberships_status_chk CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'INVITED'::text, 'SUSPENDED'::text, 'LEFT'::text])))
);


--
-- Name: company_memberships_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.company_memberships ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.company_memberships_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: discord_file_parts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discord_file_parts (
    id bigint NOT NULL,
    file_object_id bigint NOT NULL,
    chunk_id bigint NOT NULL,
    ordinal integer NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT discord_file_parts_ordinal_chk CHECK ((ordinal >= 0))
);


--
-- Name: discord_file_parts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discord_file_parts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.discord_file_parts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: discord_storage_chunks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discord_storage_chunks (
    id bigint NOT NULL,
    channel_id character varying(32) NOT NULL,
    sha256 character varying(64) NOT NULL,
    size_bytes bigint NOT NULL,
    status character varying(32) DEFAULT 'UPLOADING'::character varying NOT NULL,
    message_id character varying(32),
    attachment_id character varying(32),
    attachment_filename text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    CONSTRAINT discord_storage_chunks_active_locator_chk CHECK ((((status)::text <> 'ACTIVE'::text) OR ((message_id IS NOT NULL) AND (attachment_id IS NOT NULL)))),
    CONSTRAINT discord_storage_chunks_sha256_chk CHECK (((sha256)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT discord_storage_chunks_size_chk CHECK ((size_bytes > 0)),
    CONSTRAINT discord_storage_chunks_status_chk CHECK (((status)::text = ANY (ARRAY[('UPLOADING'::character varying)::text, ('ACTIVE'::character varying)::text, ('FAILED'::character varying)::text, ('MISSING'::character varying)::text, ('DELETED'::character varying)::text])))
);


--
-- Name: discord_storage_chunks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discord_storage_chunks ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.discord_storage_chunks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: embedding_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.embedding_records (
    id bigint NOT NULL,
    identity_hash character(64) NOT NULL,
    source_type character varying(32) NOT NULL,
    resume_parse_run_id bigint,
    job_version_id bigint,
    source_key character varying(255) NOT NULL,
    granularity character varying(64) NOT NULL,
    source_hash character(64) NOT NULL,
    task character varying(32) NOT NULL,
    provider character varying(128) NOT NULL,
    model character varying(255) NOT NULL,
    revision character varying(128) NOT NULL,
    device character varying(32) NOT NULL,
    dtype character varying(32) NOT NULL,
    dimension integer NOT NULL,
    max_length integer NOT NULL,
    normalized boolean NOT NULL,
    config_hash character(64) NOT NULL,
    embedding public.vector NOT NULL,
    superseded_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT embedding_records_config_hash_chk CHECK ((config_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT embedding_records_dimension_chk CHECK (((dimension > 0) AND (public.vector_dims(embedding) = dimension))),
    CONSTRAINT embedding_records_granularity_chk CHECK ((btrim((granularity)::text) <> ''::text)),
    CONSTRAINT embedding_records_identity_hash_chk CHECK ((identity_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT embedding_records_max_length_chk CHECK ((max_length > 0)),
    CONSTRAINT embedding_records_owner_chk CHECK (((((source_type)::text = 'RESUME_PARSE_RUN'::text) AND (resume_parse_run_id IS NOT NULL) AND (job_version_id IS NULL)) OR (((source_type)::text = 'JOB_VERSION'::text) AND (job_version_id IS NOT NULL) AND (resume_parse_run_id IS NULL)))),
    CONSTRAINT embedding_records_source_hash_chk CHECK ((source_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT embedding_records_source_key_chk CHECK ((btrim((source_key)::text) <> ''::text)),
    CONSTRAINT embedding_records_task_chk CHECK (((task)::text = ANY (ARRAY[('generic'::character varying)::text, ('retrieval_query'::character varying)::text, ('retrieval_document'::character varying)::text])))
);


--
-- Name: embedding_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.embedding_records ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.embedding_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: file_objects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.file_objects (
    id bigint NOT NULL,
    storage_provider text NOT NULL,
    bucket text NOT NULL,
    object_key text NOT NULL,
    original_filename text NOT NULL,
    mime_type text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text,
    uploaded_by_user_id bigint NOT NULL,
    status text DEFAULT 'UPLOADING'::text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    CONSTRAINT file_objects_sha256_chk CHECK (((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT file_objects_size_chk CHECK ((size_bytes >= 0)),
    CONSTRAINT file_objects_status_chk CHECK ((status = ANY (ARRAY['UPLOADING'::text, 'ACTIVE'::text, 'FAILED'::text, 'DELETED'::text])))
);


--
-- Name: file_objects_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.file_objects ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.file_objects_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: industries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.industries (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    name text NOT NULL,
    normalized_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: industries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.industries ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.industries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: interview_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.interview_events (
    id bigint NOT NULL,
    interview_id bigint NOT NULL,
    actor_user_id bigint NOT NULL,
    event_type text NOT NULL,
    starts_at timestamp(6) with time zone,
    ends_at timestamp(6) with time zone,
    timezone text,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT interview_events_type_chk CHECK ((event_type = ANY (ARRAY['SCHEDULED'::text, 'RESCHEDULED'::text, 'CANCELLED'::text])))
);


--
-- Name: interview_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.interview_events ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.interview_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: interviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.interviews (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    application_id bigint NOT NULL,
    scheduled_by_user_id bigint NOT NULL,
    interviewer_user_id bigint NOT NULL,
    starts_at timestamp(6) with time zone NOT NULL,
    ends_at timestamp(6) with time zone NOT NULL,
    timezone text NOT NULL,
    status text DEFAULT 'SCHEDULED'::text NOT NULL,
    cancelled_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT interviews_status_chk CHECK ((status = ANY (ARRAY['SCHEDULED'::text, 'CANCELLED'::text]))),
    CONSTRAINT interviews_time_order_chk CHECK ((starts_at < ends_at))
);


--
-- Name: interviews_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.interviews ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.interviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_intelligence_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_intelligence_runs (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    job_version_id bigint NOT NULL,
    pipeline_version_id bigint NOT NULL,
    requested_by_user_id bigint NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    source_snapshot jsonb NOT NULL,
    source_hash character varying(64) NOT NULL,
    dictionary_hash character varying(64) NOT NULL,
    raw_output jsonb,
    detected_language text,
    warnings jsonb,
    started_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    error_code text,
    error_message text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT job_intelligence_runs_dictionary_hash_chk CHECK (((dictionary_hash)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT job_intelligence_runs_source_hash_chk CHECK (((source_hash)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT job_intelligence_runs_status_chk CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'SUCCEEDED'::text, 'FAILED'::text]))),
    CONSTRAINT job_intelligence_runs_time_chk CHECK (((completed_at IS NULL) OR (started_at IS NULL) OR (completed_at >= started_at)))
);


--
-- Name: job_intelligence_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.job_intelligence_runs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.job_intelligence_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_version_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_version_locations (
    id bigint NOT NULL,
    job_version_id bigint NOT NULL,
    display_name text NOT NULL,
    city text,
    region text,
    country_code character(2),
    ordinal integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: job_version_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.job_version_locations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.job_version_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_version_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_version_skills (
    id bigint NOT NULL,
    job_version_id bigint NOT NULL,
    skill_id bigint NOT NULL,
    importance smallint DEFAULT 3 NOT NULL,
    is_required boolean DEFAULT true NOT NULL,
    weight numeric(7,6) DEFAULT 1.000000 NOT NULL,
    min_experience_months integer,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT job_version_skills_experience_chk CHECK (((min_experience_months IS NULL) OR (min_experience_months >= 0))),
    CONSTRAINT job_version_skills_importance_chk CHECK (((importance >= 1) AND (importance <= 5))),
    CONSTRAINT job_version_skills_weight_chk CHECK (((weight >= (0)::numeric) AND (weight <= (1)::numeric)))
);


--
-- Name: job_version_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.job_version_skills ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.job_version_skills_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_versions (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    job_id bigint NOT NULL,
    version_no integer NOT NULL,
    version_status text DEFAULT 'DRAFT'::text NOT NULL,
    title text NOT NULL,
    summary text,
    description text NOT NULL,
    responsibilities text,
    benefits text,
    employment_type text,
    workplace_type text,
    experience_min_months integer,
    experience_max_months integer,
    education_min_degree text,
    salary_min numeric(19,4),
    salary_max numeric(19,4),
    salary_currency character(3),
    created_by_user_id bigint NOT NULL,
    published_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    requirements text,
    application_deadline timestamp(6) with time zone,
    CONSTRAINT job_versions_currency_chk CHECK (((salary_currency IS NULL) OR (salary_currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT job_versions_education_min_degree_chk CHECK (((education_min_degree IS NULL) OR (education_min_degree = ANY (ARRAY['HIGH_SCHOOL'::text, 'ASSOCIATE'::text, 'BACHELOR'::text, 'MASTER'::text, 'DOCTORATE'::text])))),
    CONSTRAINT job_versions_employment_type_chk CHECK (((employment_type IS NULL) OR (employment_type = ANY (ARRAY['FULL_TIME'::text, 'PART_TIME'::text, 'CONTRACT'::text, 'INTERNSHIP'::text, 'TEMPORARY'::text, 'FREELANCE'::text, 'OTHER'::text])))),
    CONSTRAINT job_versions_experience_min_chk CHECK (((experience_min_months IS NULL) OR (experience_min_months >= 0))),
    CONSTRAINT job_versions_experience_range_chk CHECK (((experience_max_months IS NULL) OR (experience_min_months IS NULL) OR (experience_max_months >= experience_min_months))),
    CONSTRAINT job_versions_salary_range_chk CHECK (((salary_min IS NULL) OR (salary_max IS NULL) OR (salary_max >= salary_min))),
    CONSTRAINT job_versions_version_no_chk CHECK ((version_no > 0)),
    CONSTRAINT job_versions_version_status_chk CHECK ((version_status = ANY (ARRAY['DRAFT'::text, 'PUBLISHED'::text, 'SUPERSEDED'::text]))),
    CONSTRAINT job_versions_workplace_type_chk CHECK (((workplace_type IS NULL) OR (workplace_type = ANY (ARRAY['ONSITE'::text, 'HYBRID'::text, 'REMOTE'::text]))))
);


--
-- Name: job_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.job_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.job_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jobs (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    company_id bigint NOT NULL,
    created_by_user_id bigint NOT NULL,
    slug text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    first_published_at timestamp(6) with time zone,
    closed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    current_published_version_id bigint,
    CONSTRAINT jobs_status_chk CHECK ((status = ANY (ARRAY['DRAFT'::text, 'PUBLISHED'::text, 'PAUSED'::text, 'CLOSED'::text, 'ARCHIVED'::text])))
);


--
-- Name: jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.jobs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: match_score_components; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.match_score_components (
    id bigint NOT NULL,
    match_run_id bigint NOT NULL,
    component_code text NOT NULL,
    raw_score numeric(5,2),
    weight numeric(7,6) NOT NULL,
    weighted_score numeric(9,6),
    details jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT match_score_components_raw_score_chk CHECK (((raw_score >= (0)::numeric) AND (raw_score <= (100)::numeric))),
    CONSTRAINT match_score_components_weight_chk CHECK (((weight >= (0)::numeric) AND (weight <= (1)::numeric))),
    CONSTRAINT match_score_components_weighted_score_chk CHECK (((weighted_score >= (0)::numeric) AND (weighted_score <= (100)::numeric)))
);


--
-- Name: match_score_components_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.match_score_components ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.match_score_components_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: match_skill_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.match_skill_results (
    id bigint NOT NULL,
    match_run_id bigint NOT NULL,
    job_version_skill_id bigint NOT NULL,
    resume_skill_id bigint,
    status text NOT NULL,
    similarity_score numeric(7,6),
    evidence_text text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT match_skill_results_similarity_chk CHECK (((similarity_score IS NULL) OR ((similarity_score >= (0)::numeric) AND (similarity_score <= (1)::numeric)))),
    CONSTRAINT match_skill_results_status_chk CHECK ((status = ANY (ARRAY['MATCHED'::text, 'PARTIAL'::text, 'MISSING'::text])))
);


--
-- Name: match_skill_results_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.match_skill_results ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.match_skill_results_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: recruiter_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruiter_profiles (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    user_id bigint NOT NULL,
    full_name text NOT NULL,
    phone text,
    job_title text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: recruiter_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.recruiter_profiles ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.recruiter_profiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: recruitment_stages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_stages (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    company_id bigint,
    code text NOT NULL,
    name text NOT NULL,
    ordinal integer NOT NULL,
    is_terminal boolean DEFAULT false NOT NULL,
    terminal_outcome text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT recruitment_stages_code_chk CHECK ((code ~ '^[A-Z][A-Z0-9_]*$'::text)),
    CONSTRAINT recruitment_stages_ordinal_chk CHECK ((ordinal >= 0)),
    CONSTRAINT recruitment_stages_terminal_outcome_chk CHECK (((terminal_outcome IS NULL) OR (terminal_outcome = ANY (ARRAY['HIRED'::text, 'REJECTED'::text, 'WITHDRAWN'::text]))))
);


--
-- Name: recruitment_stages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.recruitment_stages ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.recruitment_stages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resume_educations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resume_educations (
    id bigint NOT NULL,
    parse_run_id bigint NOT NULL,
    institution_name text,
    degree text,
    field_of_study text,
    start_date date,
    end_date date,
    description text,
    ordinal integer DEFAULT 0 NOT NULL,
    confidence numeric(7,6),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT resume_educations_confidence_chk CHECK (((confidence IS NULL) OR ((confidence >= (0)::numeric) AND (confidence <= (1)::numeric)))),
    CONSTRAINT resume_educations_date_chk CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
    CONSTRAINT resume_educations_ordinal_chk CHECK ((ordinal >= 0))
);


--
-- Name: resume_educations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resume_educations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resume_educations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resume_experiences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resume_experiences (
    id bigint NOT NULL,
    parse_run_id bigint NOT NULL,
    company_name text,
    job_title text,
    start_date date,
    end_date date,
    is_current boolean DEFAULT false NOT NULL,
    description text,
    experience_months integer,
    ordinal integer DEFAULT 0 NOT NULL,
    confidence numeric(7,6),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT resume_experiences_confidence_chk CHECK (((confidence IS NULL) OR ((confidence >= (0)::numeric) AND (confidence <= (1)::numeric)))),
    CONSTRAINT resume_experiences_date_chk CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
    CONSTRAINT resume_experiences_months_chk CHECK (((experience_months IS NULL) OR (experience_months >= 0))),
    CONSTRAINT resume_experiences_ordinal_chk CHECK ((ordinal >= 0))
);


--
-- Name: resume_experiences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resume_experiences ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resume_experiences_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resume_parse_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resume_parse_runs (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    resume_version_id bigint NOT NULL,
    pipeline_version_id bigint NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    raw_text text,
    raw_output jsonb,
    detected_language text,
    warnings jsonb,
    started_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    error_code text,
    error_message text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT resume_parse_runs_status_chk CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'SUCCEEDED'::text, 'FAILED'::text]))),
    CONSTRAINT resume_parse_runs_time_chk CHECK (((completed_at IS NULL) OR (started_at IS NULL) OR (completed_at >= started_at)))
);


--
-- Name: resume_parse_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resume_parse_runs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resume_parse_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resume_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resume_skills (
    id bigint NOT NULL,
    parse_run_id bigint NOT NULL,
    skill_id bigint NOT NULL,
    confidence numeric(7,6),
    evidence_text text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT resume_skills_confidence_chk CHECK (((confidence IS NULL) OR ((confidence >= (0)::numeric) AND (confidence <= (1)::numeric))))
);


--
-- Name: resume_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resume_skills ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resume_skills_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resume_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resume_versions (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    resume_id bigint NOT NULL,
    version_no integer NOT NULL,
    file_object_id bigint NOT NULL,
    created_by_user_id bigint NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT resume_versions_version_no_chk CHECK ((version_no > 0))
);


--
-- Name: resume_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resume_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resume_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: resumes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resumes (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    candidate_profile_id bigint NOT NULL,
    name text NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    current_version_id bigint
);


--
-- Name: resumes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.resumes ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.resumes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: role_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_requests (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    user_id bigint NOT NULL,
    role_code character varying(32) NOT NULL,
    status character varying(32) DEFAULT 'PENDING'::character varying NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    request_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    reviewed_by_user_id bigint,
    reviewed_at timestamp(6) with time zone,
    decision_reason character varying(500),
    company_id bigint
);


--
-- Name: role_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.role_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: role_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.role_requests_id_seq OWNED BY public.role_requests.id;


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id bigint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    description text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT roles_code_chk CHECK ((code ~ '^[A-Z][A-Z0-9_]*$'::text))
);


--
-- Name: roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.roles ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: saved_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_jobs (
    id bigint NOT NULL,
    candidate_profile_id bigint NOT NULL,
    job_id bigint NOT NULL,
    saved_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: saved_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.saved_jobs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.saved_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: skill_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.skill_categories (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    description text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT skill_categories_code_chk CHECK ((code ~ '^[A-Z][A-Z0-9_]*$'::text))
);


--
-- Name: skill_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.skill_categories ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.skill_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.skills (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    category_id bigint,
    name text NOT NULL,
    normalized_name text NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT skills_normalized_name_chk CHECK (((normalized_name = lower(btrim(normalized_name))) AND (length(normalized_name) > 0)))
);


--
-- Name: skills_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.skills ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.skills_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    role_id bigint NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: user_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.user_roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id bigint NOT NULL,
    public_id character varying(12) DEFAULT public.generate_public_id() NOT NULL,
    email public.citext NOT NULL,
    password_hash text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    email_verified_at timestamp(6) with time zone,
    last_login_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp(6) with time zone,
    avatar_file_object_id bigint,
    avatar_url text,
    CONSTRAINT users_status_chk CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'DISABLED'::text, 'PENDING_VERIFICATION'::text, 'DELETED'::text])))
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.users ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: role_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_requests ALTER COLUMN id SET DEFAULT nextval('public.role_requests_id_seq'::regclass);


--
-- Name: ai_pipeline_versions ai_pipeline_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_pipeline_versions
    ADD CONSTRAINT ai_pipeline_versions_pkey PRIMARY KEY (id);


--
-- Name: application_match_runs application_match_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_match_runs
    ADD CONSTRAINT application_match_runs_pkey PRIMARY KEY (id);


--
-- Name: application_stage_history application_stage_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_stage_history
    ADD CONSTRAINT application_stage_history_pkey PRIMARY KEY (id);


--
-- Name: applications applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_pkey PRIMARY KEY (id);


--
-- Name: audit_events audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: auth_tokens auth_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_pkey PRIMARY KEY (id);


--
-- Name: candidate_profiles candidate_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_profiles
    ADD CONSTRAINT candidate_profiles_pkey PRIMARY KEY (id);


--
-- Name: companies companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (id);


--
-- Name: company_industries company_industries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_industries
    ADD CONSTRAINT company_industries_pkey PRIMARY KEY (company_id, industry_id);


--
-- Name: company_memberships company_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_memberships
    ADD CONSTRAINT company_memberships_pkey PRIMARY KEY (id);


--
-- Name: discord_file_parts discord_file_parts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discord_file_parts
    ADD CONSTRAINT discord_file_parts_pkey PRIMARY KEY (id);


--
-- Name: discord_storage_chunks discord_storage_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discord_storage_chunks
    ADD CONSTRAINT discord_storage_chunks_pkey PRIMARY KEY (id);


--
-- Name: embedding_records embedding_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.embedding_records
    ADD CONSTRAINT embedding_records_pkey PRIMARY KEY (id);


--
-- Name: file_objects file_objects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.file_objects
    ADD CONSTRAINT file_objects_pkey PRIMARY KEY (id);


--
-- Name: industries industries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.industries
    ADD CONSTRAINT industries_pkey PRIMARY KEY (id);


--
-- Name: interview_events interview_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_events
    ADD CONSTRAINT interview_events_pkey PRIMARY KEY (id);


--
-- Name: interviews interviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interviews
    ADD CONSTRAINT interviews_pkey PRIMARY KEY (id);


--
-- Name: job_intelligence_runs job_intelligence_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_intelligence_runs
    ADD CONSTRAINT job_intelligence_runs_pkey PRIMARY KEY (id);


--
-- Name: job_version_locations job_version_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_version_locations
    ADD CONSTRAINT job_version_locations_pkey PRIMARY KEY (id);


--
-- Name: job_version_skills job_version_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_version_skills
    ADD CONSTRAINT job_version_skills_pkey PRIMARY KEY (id);


--
-- Name: job_versions job_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_versions
    ADD CONSTRAINT job_versions_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: match_score_components match_score_components_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_score_components
    ADD CONSTRAINT match_score_components_pkey PRIMARY KEY (id);


--
-- Name: match_skill_results match_skill_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_skill_results
    ADD CONSTRAINT match_skill_results_pkey PRIMARY KEY (id);


--
-- Name: recruiter_profiles recruiter_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruiter_profiles
    ADD CONSTRAINT recruiter_profiles_pkey PRIMARY KEY (id);


--
-- Name: recruitment_stages recruitment_stages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_stages
    ADD CONSTRAINT recruitment_stages_pkey PRIMARY KEY (id);


--
-- Name: resume_educations resume_educations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_educations
    ADD CONSTRAINT resume_educations_pkey PRIMARY KEY (id);


--
-- Name: resume_experiences resume_experiences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_experiences
    ADD CONSTRAINT resume_experiences_pkey PRIMARY KEY (id);


--
-- Name: resume_parse_runs resume_parse_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_parse_runs
    ADD CONSTRAINT resume_parse_runs_pkey PRIMARY KEY (id);


--
-- Name: resume_skills resume_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_skills
    ADD CONSTRAINT resume_skills_pkey PRIMARY KEY (id);


--
-- Name: resume_versions resume_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_versions
    ADD CONSTRAINT resume_versions_pkey PRIMARY KEY (id);


--
-- Name: resumes resumes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resumes
    ADD CONSTRAINT resumes_pkey PRIMARY KEY (id);


--
-- Name: role_requests role_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_requests
    ADD CONSTRAINT role_requests_pkey PRIMARY KEY (id);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: saved_jobs saved_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_jobs
    ADD CONSTRAINT saved_jobs_pkey PRIMARY KEY (id);


--
-- Name: skill_categories skill_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skill_categories
    ADD CONSTRAINT skill_categories_pkey PRIMARY KEY (id);


--
-- Name: skills skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills
    ADD CONSTRAINT skills_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: ai_pipeline_versions_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ai_pipeline_versions_code_uq ON public.ai_pipeline_versions USING btree (code);


--
-- Name: ai_pipeline_versions_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ai_pipeline_versions_public_id_uq ON public.ai_pipeline_versions USING btree (public_id);


--
-- Name: application_match_runs_application_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX application_match_runs_application_created_idx ON public.application_match_runs USING btree (application_id, created_at DESC);


--
-- Name: application_match_runs_id_application_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX application_match_runs_id_application_uq ON public.application_match_runs USING btree (id, application_id);


--
-- Name: application_match_runs_job_score_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX application_match_runs_job_score_idx ON public.application_match_runs USING btree (job_version_id, overall_score DESC) WHERE (status = 'SUCCEEDED'::text);


--
-- Name: application_match_runs_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX application_match_runs_public_id_uq ON public.application_match_runs USING btree (public_id);


--
-- Name: application_stage_history_application_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX application_stage_history_application_created_idx ON public.application_stage_history USING btree (application_id, created_at DESC);


--
-- Name: applications_candidate_applied_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX applications_candidate_applied_idx ON public.applications USING btree (candidate_profile_id, applied_at DESC);


--
-- Name: applications_job_candidate_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX applications_job_candidate_uq ON public.applications USING btree (job_id, candidate_profile_id);


--
-- Name: applications_job_stage_applied_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX applications_job_stage_applied_idx ON public.applications USING btree (job_id, current_stage_id, applied_at DESC);


--
-- Name: applications_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX applications_public_id_uq ON public.applications USING btree (public_id);


--
-- Name: audit_events_action_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_action_created_idx ON public.audit_events USING btree (action, created_at DESC);


--
-- Name: audit_events_actor_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_actor_created_idx ON public.audit_events USING btree (actor_user_id, created_at DESC);


--
-- Name: audit_events_entity_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_entity_created_idx ON public.audit_events USING btree (entity_type, entity_id, created_at DESC);


--
-- Name: audit_events_request_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_request_id_idx ON public.audit_events USING btree (request_id);


--
-- Name: auth_sessions_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_sessions_public_id_uq ON public.auth_sessions USING btree (public_id);


--
-- Name: auth_sessions_user_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_expiry_idx ON public.auth_sessions USING btree (user_id, expires_at);


--
-- Name: auth_tokens_user_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_tokens_user_type_idx ON public.auth_tokens USING btree (user_id, token_type, expires_at);


--
-- Name: candidate_profiles_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX candidate_profiles_public_id_uq ON public.candidate_profiles USING btree (public_id);


--
-- Name: candidate_profiles_user_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX candidate_profiles_user_id_uq ON public.candidate_profiles USING btree (user_id);


--
-- Name: companies_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_name_trgm_idx ON public.companies USING gin (name public.gin_trgm_ops);


--
-- Name: companies_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX companies_public_id_uq ON public.companies USING btree (public_id);


--
-- Name: companies_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX companies_slug_uq ON public.companies USING btree (slug);


--
-- Name: companies_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_status_idx ON public.companies USING btree (status);


--
-- Name: company_industries_company_ordinal_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX company_industries_company_ordinal_uq ON public.company_industries USING btree (company_id, ordinal);


--
-- Name: company_industries_industry_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX company_industries_industry_id_idx ON public.company_industries USING btree (industry_id);


--
-- Name: company_memberships_company_user_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX company_memberships_company_user_uq ON public.company_memberships USING btree (company_id, user_id);


--
-- Name: company_memberships_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX company_memberships_user_status_idx ON public.company_memberships USING btree (user_id, status);


--
-- Name: discord_file_parts_chunk_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discord_file_parts_chunk_id_idx ON public.discord_file_parts USING btree (chunk_id);


--
-- Name: discord_file_parts_file_ordinal_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX discord_file_parts_file_ordinal_uq ON public.discord_file_parts USING btree (file_object_id, ordinal);


--
-- Name: discord_storage_chunks_message_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discord_storage_chunks_message_idx ON public.discord_storage_chunks USING btree (channel_id, message_id);


--
-- Name: discord_storage_chunks_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discord_storage_chunks_status_idx ON public.discord_storage_chunks USING btree (status);


--
-- Name: embedding_records_identity_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX embedding_records_identity_hash_uq ON public.embedding_records USING btree (identity_hash);


--
-- Name: embedding_records_job_current_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX embedding_records_job_current_idx ON public.embedding_records USING btree (job_version_id, superseded_at);


--
-- Name: embedding_records_job_source_current_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX embedding_records_job_source_current_uq ON public.embedding_records USING btree (job_version_id, source_key, task, provider, model, revision) WHERE ((superseded_at IS NULL) AND (job_version_id IS NOT NULL));


--
-- Name: embedding_records_profile_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX embedding_records_profile_idx ON public.embedding_records USING btree (provider, model, revision, config_hash, task);


--
-- Name: embedding_records_resume_current_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX embedding_records_resume_current_idx ON public.embedding_records USING btree (resume_parse_run_id, superseded_at);


--
-- Name: embedding_records_resume_source_current_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX embedding_records_resume_source_current_uq ON public.embedding_records USING btree (resume_parse_run_id, source_key, task, provider, model, revision) WHERE ((superseded_at IS NULL) AND (resume_parse_run_id IS NOT NULL));


--
-- Name: file_objects_storage_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX file_objects_storage_key_uq ON public.file_objects USING btree (storage_provider, bucket, object_key);


--
-- Name: industries_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX industries_name_trgm_idx ON public.industries USING gin (name public.gin_trgm_ops);


--
-- Name: industries_normalized_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX industries_normalized_name_uq ON public.industries USING btree (normalized_name);


--
-- Name: industries_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX industries_public_id_uq ON public.industries USING btree (public_id);


--
-- Name: interview_events_interview_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interview_events_interview_created_idx ON public.interview_events USING btree (interview_id, created_at);


--
-- Name: interviews_application_starts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interviews_application_starts_idx ON public.interviews USING btree (application_id, starts_at);


--
-- Name: interviews_interviewer_starts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interviews_interviewer_starts_idx ON public.interviews USING btree (interviewer_user_id, starts_at);


--
-- Name: interviews_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX interviews_public_id_uq ON public.interviews USING btree (public_id);


--
-- Name: job_intelligence_runs_pipeline_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_intelligence_runs_pipeline_created_idx ON public.job_intelligence_runs USING btree (pipeline_version_id, created_at DESC);


--
-- Name: job_intelligence_runs_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_intelligence_runs_public_id_uq ON public.job_intelligence_runs USING btree (public_id);


--
-- Name: job_intelligence_runs_version_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_intelligence_runs_version_created_idx ON public.job_intelligence_runs USING btree (job_version_id, created_at DESC);


--
-- Name: job_version_locations_geo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_version_locations_geo_idx ON public.job_version_locations USING btree (country_code, region, city);


--
-- Name: job_version_locations_version_ordinal_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_version_locations_version_ordinal_uq ON public.job_version_locations USING btree (job_version_id, ordinal);


--
-- Name: job_version_skills_skill_required_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_version_skills_skill_required_idx ON public.job_version_skills USING btree (skill_id, is_required);


--
-- Name: job_version_skills_version_skill_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_version_skills_version_skill_uq ON public.job_version_skills USING btree (job_version_id, skill_id);


--
-- Name: job_versions_id_job_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_versions_id_job_uq ON public.job_versions USING btree (id, job_id);


--
-- Name: job_versions_job_published_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_versions_job_published_idx ON public.job_versions USING btree (job_id, published_at DESC);


--
-- Name: job_versions_job_version_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_versions_job_version_uq ON public.job_versions USING btree (job_id, version_no);


--
-- Name: job_versions_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX job_versions_public_id_uq ON public.job_versions USING btree (public_id);


--
-- Name: job_versions_title_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_versions_title_trgm_idx ON public.job_versions USING gin (title public.gin_trgm_ops);


--
-- Name: jobs_company_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX jobs_company_slug_uq ON public.jobs USING btree (company_id, slug);


--
-- Name: jobs_company_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_company_status_idx ON public.jobs USING btree (company_id, status);


--
-- Name: jobs_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX jobs_public_id_uq ON public.jobs USING btree (public_id);


--
-- Name: match_score_components_run_component_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX match_score_components_run_component_uq ON public.match_score_components USING btree (match_run_id, component_code);


--
-- Name: match_skill_results_match_run_skill_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX match_skill_results_match_run_skill_uq ON public.match_skill_results USING btree (match_run_id, job_version_skill_id);


--
-- Name: match_skill_results_run_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX match_skill_results_run_status_idx ON public.match_skill_results USING btree (match_run_id, status);


--
-- Name: recruiter_profiles_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recruiter_profiles_public_id_uq ON public.recruiter_profiles USING btree (public_id);


--
-- Name: recruiter_profiles_user_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recruiter_profiles_user_id_uq ON public.recruiter_profiles USING btree (user_id);


--
-- Name: recruitment_stages_company_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recruitment_stages_company_code_uq ON public.recruitment_stages USING btree (company_id, code) NULLS NOT DISTINCT;


--
-- Name: recruitment_stages_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recruitment_stages_public_id_uq ON public.recruitment_stages USING btree (public_id);


--
-- Name: resume_educations_parse_ordinal_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resume_educations_parse_ordinal_idx ON public.resume_educations USING btree (parse_run_id, ordinal);


--
-- Name: resume_experiences_parse_ordinal_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resume_experiences_parse_ordinal_idx ON public.resume_experiences USING btree (parse_run_id, ordinal);


--
-- Name: resume_parse_runs_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resume_parse_runs_public_id_uq ON public.resume_parse_runs USING btree (public_id);


--
-- Name: resume_parse_runs_version_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resume_parse_runs_version_created_idx ON public.resume_parse_runs USING btree (resume_version_id, created_at DESC);


--
-- Name: resume_skills_parse_skill_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resume_skills_parse_skill_uq ON public.resume_skills USING btree (parse_run_id, skill_id);


--
-- Name: resume_skills_skill_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resume_skills_skill_idx ON public.resume_skills USING btree (skill_id);


--
-- Name: resume_versions_id_resume_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resume_versions_id_resume_uq ON public.resume_versions USING btree (id, resume_id);


--
-- Name: resume_versions_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resume_versions_public_id_uq ON public.resume_versions USING btree (public_id);


--
-- Name: resume_versions_resume_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resume_versions_resume_created_idx ON public.resume_versions USING btree (resume_id, created_at DESC);


--
-- Name: resume_versions_resume_version_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resume_versions_resume_version_uq ON public.resume_versions USING btree (resume_id, version_no);


--
-- Name: resumes_candidate_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX resumes_candidate_active_idx ON public.resumes USING btree (candidate_profile_id, deleted_at);


--
-- Name: resumes_one_default_per_candidate_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resumes_one_default_per_candidate_uq ON public.resumes USING btree (candidate_profile_id) WHERE ((is_default = true) AND (deleted_at IS NULL));


--
-- Name: resumes_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX resumes_public_id_uq ON public.resumes USING btree (public_id);


--
-- Name: role_requests_company_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX role_requests_company_id_idx ON public.role_requests USING btree (company_id);


--
-- Name: role_requests_pending_role_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX role_requests_pending_role_uq ON public.role_requests USING btree (user_id, role_code) WHERE ((status)::text = 'PENDING'::text);


--
-- Name: role_requests_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX role_requests_public_id_uq ON public.role_requests USING btree (public_id);


--
-- Name: role_requests_reviewer_reviewed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX role_requests_reviewer_reviewed_idx ON public.role_requests USING btree (reviewed_by_user_id, reviewed_at DESC);


--
-- Name: role_requests_role_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX role_requests_role_status_created_idx ON public.role_requests USING btree (role_code, status, created_at DESC);


--
-- Name: role_requests_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX role_requests_user_status_idx ON public.role_requests USING btree (user_id, status);


--
-- Name: roles_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX roles_code_uq ON public.roles USING btree (code);


--
-- Name: saved_jobs_candidate_job_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX saved_jobs_candidate_job_uq ON public.saved_jobs USING btree (candidate_profile_id, job_id);


--
-- Name: saved_jobs_candidate_saved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_jobs_candidate_saved_idx ON public.saved_jobs USING btree (candidate_profile_id, saved_at DESC);


--
-- Name: saved_jobs_job_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_jobs_job_id_idx ON public.saved_jobs USING btree (job_id);


--
-- Name: skill_categories_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX skill_categories_code_uq ON public.skill_categories USING btree (code);


--
-- Name: skill_categories_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX skill_categories_public_id_uq ON public.skill_categories USING btree (public_id);


--
-- Name: skills_category_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX skills_category_active_idx ON public.skills USING btree (category_id, is_active);


--
-- Name: skills_normalized_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX skills_normalized_name_trgm_idx ON public.skills USING gin (normalized_name public.gin_trgm_ops);


--
-- Name: skills_normalized_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX skills_normalized_name_uq ON public.skills USING btree (normalized_name);


--
-- Name: skills_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX skills_public_id_uq ON public.skills USING btree (public_id);


--
-- Name: user_roles_user_role_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_roles_user_role_uq ON public.user_roles USING btree (user_id, role_id);


--
-- Name: users_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_uq ON public.users USING btree (email);


--
-- Name: users_public_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_public_id_uq ON public.users USING btree (public_id);


--
-- Name: application_match_runs application_match_runs_validate_refs; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER application_match_runs_validate_refs BEFORE INSERT OR UPDATE OF application_id, resume_parse_run_id, job_version_id ON public.application_match_runs FOR EACH ROW EXECUTE FUNCTION public.validate_application_match_run_refs();


--
-- Name: applications applications_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER applications_set_updated_at BEFORE UPDATE ON public.applications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: applications applications_validate_snapshot_refs; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER applications_validate_snapshot_refs BEFORE INSERT OR UPDATE OF job_id, job_version_id, candidate_profile_id, resume_version_id ON public.applications FOR EACH ROW EXECUTE FUNCTION public.validate_application_snapshot_refs();


--
-- Name: candidate_profiles candidate_profiles_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER candidate_profiles_set_updated_at BEFORE UPDATE ON public.candidate_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: companies companies_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER companies_set_updated_at BEFORE UPDATE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: company_memberships company_memberships_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER company_memberships_set_updated_at BEFORE UPDATE ON public.company_memberships FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: discord_storage_chunks discord_storage_chunks_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER discord_storage_chunks_set_updated_at BEFORE UPDATE ON public.discord_storage_chunks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: jobs jobs_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER jobs_set_updated_at BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: recruiter_profiles recruiter_profiles_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recruiter_profiles_set_updated_at BEFORE UPDATE ON public.recruiter_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: recruitment_stages recruitment_stages_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recruitment_stages_set_updated_at BEFORE UPDATE ON public.recruitment_stages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: resumes resumes_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER resumes_set_updated_at BEFORE UPDATE ON public.resumes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: skill_categories skill_categories_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER skill_categories_set_updated_at BEFORE UPDATE ON public.skill_categories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: skills skills_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER skills_set_updated_at BEFORE UPDATE ON public.skills FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: users users_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: application_match_runs application_match_runs_application_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_match_runs
    ADD CONSTRAINT application_match_runs_application_id_fk FOREIGN KEY (application_id) REFERENCES public.applications(id) ON DELETE CASCADE;


--
-- Name: application_match_runs application_match_runs_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_match_runs
    ADD CONSTRAINT application_match_runs_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE RESTRICT;


--
-- Name: application_match_runs application_match_runs_pipeline_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_match_runs
    ADD CONSTRAINT application_match_runs_pipeline_version_id_fk FOREIGN KEY (pipeline_version_id) REFERENCES public.ai_pipeline_versions(id) ON DELETE RESTRICT;


--
-- Name: application_match_runs application_match_runs_resume_parse_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_match_runs
    ADD CONSTRAINT application_match_runs_resume_parse_run_id_fk FOREIGN KEY (resume_parse_run_id) REFERENCES public.resume_parse_runs(id) ON DELETE RESTRICT;


--
-- Name: application_stage_history application_stage_history_application_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_stage_history
    ADD CONSTRAINT application_stage_history_application_id_fk FOREIGN KEY (application_id) REFERENCES public.applications(id) ON DELETE CASCADE;


--
-- Name: application_stage_history application_stage_history_changed_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_stage_history
    ADD CONSTRAINT application_stage_history_changed_by_user_id_fk FOREIGN KEY (changed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: application_stage_history application_stage_history_from_stage_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_stage_history
    ADD CONSTRAINT application_stage_history_from_stage_id_fk FOREIGN KEY (from_stage_id) REFERENCES public.recruitment_stages(id) ON DELETE RESTRICT;


--
-- Name: application_stage_history application_stage_history_to_stage_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_stage_history
    ADD CONSTRAINT application_stage_history_to_stage_id_fk FOREIGN KEY (to_stage_id) REFERENCES public.recruitment_stages(id) ON DELETE RESTRICT;


--
-- Name: applications applications_candidate_profile_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_candidate_profile_id_fk FOREIGN KEY (candidate_profile_id) REFERENCES public.candidate_profiles(id) ON DELETE RESTRICT;


--
-- Name: applications applications_current_match_run_belongs_to_application_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_current_match_run_belongs_to_application_fk FOREIGN KEY (current_match_run_id, id) REFERENCES public.application_match_runs(id, application_id) ON DELETE RESTRICT;


--
-- Name: applications applications_current_stage_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_current_stage_id_fk FOREIGN KEY (current_stage_id) REFERENCES public.recruitment_stages(id) ON DELETE RESTRICT;


--
-- Name: applications applications_job_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_job_id_fk FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE RESTRICT;


--
-- Name: applications applications_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE RESTRICT;


--
-- Name: applications applications_resume_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.applications
    ADD CONSTRAINT applications_resume_version_id_fk FOREIGN KEY (resume_version_id) REFERENCES public.resume_versions(id) ON DELETE RESTRICT;


--
-- Name: audit_events audit_events_actor_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_actor_user_id_fk FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: auth_sessions auth_sessions_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: auth_tokens auth_tokens_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: candidate_profiles candidate_profiles_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_profiles
    ADD CONSTRAINT candidate_profiles_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: companies companies_created_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_created_by_user_id_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: company_industries company_industries_company_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_industries
    ADD CONSTRAINT company_industries_company_id_fk FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: company_industries company_industries_industry_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_industries
    ADD CONSTRAINT company_industries_industry_id_fk FOREIGN KEY (industry_id) REFERENCES public.industries(id) ON DELETE RESTRICT;


--
-- Name: company_memberships company_memberships_company_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_memberships
    ADD CONSTRAINT company_memberships_company_id_fk FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT;


--
-- Name: company_memberships company_memberships_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_memberships
    ADD CONSTRAINT company_memberships_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: discord_file_parts discord_file_parts_chunk_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discord_file_parts
    ADD CONSTRAINT discord_file_parts_chunk_fk FOREIGN KEY (chunk_id) REFERENCES public.discord_storage_chunks(id) ON DELETE RESTRICT;


--
-- Name: discord_file_parts discord_file_parts_file_object_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discord_file_parts
    ADD CONSTRAINT discord_file_parts_file_object_fk FOREIGN KEY (file_object_id) REFERENCES public.file_objects(id) ON DELETE CASCADE;


--
-- Name: embedding_records embedding_records_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.embedding_records
    ADD CONSTRAINT embedding_records_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE CASCADE;


--
-- Name: embedding_records embedding_records_resume_parse_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.embedding_records
    ADD CONSTRAINT embedding_records_resume_parse_run_id_fk FOREIGN KEY (resume_parse_run_id) REFERENCES public.resume_parse_runs(id) ON DELETE CASCADE;


--
-- Name: file_objects file_objects_uploaded_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.file_objects
    ADD CONSTRAINT file_objects_uploaded_by_user_id_fk FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: interview_events interview_events_actor_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_events
    ADD CONSTRAINT interview_events_actor_user_id_fk FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: interview_events interview_events_interview_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_events
    ADD CONSTRAINT interview_events_interview_id_fk FOREIGN KEY (interview_id) REFERENCES public.interviews(id) ON DELETE CASCADE;


--
-- Name: interviews interviews_application_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interviews
    ADD CONSTRAINT interviews_application_id_fk FOREIGN KEY (application_id) REFERENCES public.applications(id) ON DELETE CASCADE;


--
-- Name: interviews interviews_interviewer_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interviews
    ADD CONSTRAINT interviews_interviewer_user_id_fk FOREIGN KEY (interviewer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: interviews interviews_scheduled_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interviews
    ADD CONSTRAINT interviews_scheduled_by_user_id_fk FOREIGN KEY (scheduled_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_intelligence_runs job_intelligence_runs_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_intelligence_runs
    ADD CONSTRAINT job_intelligence_runs_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE RESTRICT;


--
-- Name: job_intelligence_runs job_intelligence_runs_pipeline_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_intelligence_runs
    ADD CONSTRAINT job_intelligence_runs_pipeline_version_id_fk FOREIGN KEY (pipeline_version_id) REFERENCES public.ai_pipeline_versions(id) ON DELETE RESTRICT;


--
-- Name: job_intelligence_runs job_intelligence_runs_requested_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_intelligence_runs
    ADD CONSTRAINT job_intelligence_runs_requested_by_user_id_fk FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_version_locations job_version_locations_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_version_locations
    ADD CONSTRAINT job_version_locations_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE CASCADE;


--
-- Name: job_version_skills job_version_skills_job_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_version_skills
    ADD CONSTRAINT job_version_skills_job_version_id_fk FOREIGN KEY (job_version_id) REFERENCES public.job_versions(id) ON DELETE CASCADE;


--
-- Name: job_version_skills job_version_skills_skill_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_version_skills
    ADD CONSTRAINT job_version_skills_skill_id_fk FOREIGN KEY (skill_id) REFERENCES public.skills(id) ON DELETE RESTRICT;


--
-- Name: job_versions job_versions_created_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_versions
    ADD CONSTRAINT job_versions_created_by_user_id_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_versions job_versions_job_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_versions
    ADD CONSTRAINT job_versions_job_id_fk FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE RESTRICT;


--
-- Name: jobs jobs_company_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_company_id_fk FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE RESTRICT;


--
-- Name: jobs jobs_created_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_created_by_user_id_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: jobs jobs_current_published_version_belongs_to_job_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_current_published_version_belongs_to_job_fk FOREIGN KEY (current_published_version_id, id) REFERENCES public.job_versions(id, job_id) ON DELETE RESTRICT;


--
-- Name: match_score_components match_score_components_match_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_score_components
    ADD CONSTRAINT match_score_components_match_run_id_fk FOREIGN KEY (match_run_id) REFERENCES public.application_match_runs(id) ON DELETE CASCADE;


--
-- Name: match_skill_results match_skill_results_job_version_skill_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_skill_results
    ADD CONSTRAINT match_skill_results_job_version_skill_id_fk FOREIGN KEY (job_version_skill_id) REFERENCES public.job_version_skills(id) ON DELETE RESTRICT;


--
-- Name: match_skill_results match_skill_results_match_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_skill_results
    ADD CONSTRAINT match_skill_results_match_run_id_fk FOREIGN KEY (match_run_id) REFERENCES public.application_match_runs(id) ON DELETE CASCADE;


--
-- Name: match_skill_results match_skill_results_resume_skill_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_skill_results
    ADD CONSTRAINT match_skill_results_resume_skill_id_fk FOREIGN KEY (resume_skill_id) REFERENCES public.resume_skills(id) ON DELETE RESTRICT;


--
-- Name: recruiter_profiles recruiter_profiles_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruiter_profiles
    ADD CONSTRAINT recruiter_profiles_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: recruitment_stages recruitment_stages_company_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_stages
    ADD CONSTRAINT recruitment_stages_company_id_fk FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: resume_educations resume_educations_parse_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_educations
    ADD CONSTRAINT resume_educations_parse_run_id_fk FOREIGN KEY (parse_run_id) REFERENCES public.resume_parse_runs(id) ON DELETE CASCADE;


--
-- Name: resume_experiences resume_experiences_parse_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_experiences
    ADD CONSTRAINT resume_experiences_parse_run_id_fk FOREIGN KEY (parse_run_id) REFERENCES public.resume_parse_runs(id) ON DELETE CASCADE;


--
-- Name: resume_parse_runs resume_parse_runs_pipeline_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_parse_runs
    ADD CONSTRAINT resume_parse_runs_pipeline_version_id_fk FOREIGN KEY (pipeline_version_id) REFERENCES public.ai_pipeline_versions(id) ON DELETE RESTRICT;


--
-- Name: resume_parse_runs resume_parse_runs_resume_version_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_parse_runs
    ADD CONSTRAINT resume_parse_runs_resume_version_id_fk FOREIGN KEY (resume_version_id) REFERENCES public.resume_versions(id) ON DELETE RESTRICT;


--
-- Name: resume_skills resume_skills_parse_run_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_skills
    ADD CONSTRAINT resume_skills_parse_run_id_fk FOREIGN KEY (parse_run_id) REFERENCES public.resume_parse_runs(id) ON DELETE CASCADE;


--
-- Name: resume_skills resume_skills_skill_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_skills
    ADD CONSTRAINT resume_skills_skill_id_fk FOREIGN KEY (skill_id) REFERENCES public.skills(id) ON DELETE RESTRICT;


--
-- Name: resume_versions resume_versions_created_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_versions
    ADD CONSTRAINT resume_versions_created_by_user_id_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: resume_versions resume_versions_file_object_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_versions
    ADD CONSTRAINT resume_versions_file_object_id_fk FOREIGN KEY (file_object_id) REFERENCES public.file_objects(id) ON DELETE RESTRICT;


--
-- Name: resume_versions resume_versions_resume_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resume_versions
    ADD CONSTRAINT resume_versions_resume_id_fk FOREIGN KEY (resume_id) REFERENCES public.resumes(id) ON DELETE RESTRICT;


--
-- Name: resumes resumes_candidate_profile_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resumes
    ADD CONSTRAINT resumes_candidate_profile_id_fk FOREIGN KEY (candidate_profile_id) REFERENCES public.candidate_profiles(id) ON DELETE RESTRICT;


--
-- Name: resumes resumes_current_version_belongs_to_resume_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resumes
    ADD CONSTRAINT resumes_current_version_belongs_to_resume_fk FOREIGN KEY (current_version_id, id) REFERENCES public.resume_versions(id, resume_id) ON DELETE RESTRICT;


--
-- Name: role_requests role_requests_company_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_requests
    ADD CONSTRAINT role_requests_company_id_fk FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: role_requests role_requests_reviewed_by_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_requests
    ADD CONSTRAINT role_requests_reviewed_by_user_id_fk FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: role_requests role_requests_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_requests
    ADD CONSTRAINT role_requests_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: saved_jobs saved_jobs_candidate_profile_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_jobs
    ADD CONSTRAINT saved_jobs_candidate_profile_id_fk FOREIGN KEY (candidate_profile_id) REFERENCES public.candidate_profiles(id) ON DELETE CASCADE;


--
-- Name: saved_jobs saved_jobs_job_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_jobs
    ADD CONSTRAINT saved_jobs_job_id_fk FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: skills skills_category_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills
    ADD CONSTRAINT skills_category_id_fk FOREIGN KEY (category_id) REFERENCES public.skill_categories(id) ON DELETE SET NULL;


--
-- Name: user_roles user_roles_role_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_role_id_fk FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE RESTRICT;


--
-- Name: user_roles user_roles_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_avatar_file_object_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_avatar_file_object_id_fk FOREIGN KEY (avatar_file_object_id) REFERENCES public.file_objects(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--


-- HireSense reference and AI pipeline data
SET search_path = public, pg_catalog;

-- HireSense internship system seed (roles, taxonomy, stages, AI pipelines)

INSERT INTO roles (code, name, description)
VALUES
  ('CANDIDATE', 'Candidate', 'Job seeker account'),
  ('RECRUITER', 'Recruiter', 'Recruiter / hiring team account'),
  ('ADMIN', 'Administrator', 'HireSense system administrator')
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;

INSERT INTO skill_categories (code, name, description)
VALUES
  ('PROGRAMMING_LANGUAGE', 'Programming Language', 'Programming languages used in software development.'),
  ('FRONTEND', 'Frontend', 'Frontend frameworks, libraries, and browser technologies.'),
  ('BACKEND', 'Backend', 'Backend frameworks, runtimes, and server-side technologies.'),
  ('DATABASE', 'Database', 'Relational, document, key-value, and other database technologies.'),
  ('CLOUD', 'Cloud', 'Cloud platforms and cloud-native services.'),
  ('DEVOPS', 'DevOps', 'CI/CD, containers, infrastructure, and operational tooling.'),
  ('TESTING', 'Testing', 'Software testing frameworks, techniques, and tooling.'),
  ('AI_ML', 'AI / Machine Learning', 'Artificial intelligence and machine learning technologies.'),
  ('DATA', 'Data', 'Data engineering, analytics, and data processing technologies.'),
  ('SOFT_SKILL', 'Soft Skill', 'Non-technical professional and interpersonal skills.'),
  ('LANGUAGE', 'Language', 'Natural language proficiency and communication languages.')
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;

INSERT INTO recruitment_stages (company_id, code, name, ordinal, is_terminal, terminal_outcome)
VALUES
  (NULL, 'APPLIED', 'Applied', 10, false, NULL),
  (NULL, 'SCREENING', 'Screening', 20, false, NULL),
  (NULL, 'SHORTLISTED', 'Shortlisted', 30, false, NULL),
  (NULL, 'INTERVIEW', 'Interview', 40, false, NULL),
  (NULL, 'OFFER', 'Offer', 50, false, NULL),
  (NULL, 'HIRED', 'Hired', 60, true, 'HIRED'),
  (NULL, 'REJECTED', 'Rejected', 70, true, 'REJECTED'),
  (NULL, 'WITHDRAWN', 'Withdrawn', 80, true, 'WITHDRAWN');

INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
VALUES (
  'resume-parser-v1.2',
  'RESUME_PARSER',
  '1.2.0',
  $json$
{"phase":"internship","skillAliases":{"js":"javascript","java script":"javascript","ecmascript":"javascript","ecma script":"javascript","es6":"javascript","es2015":"javascript","es2016":"javascript","es2017":"javascript","es2018":"javascript","es2019":"javascript","es2020":"javascript","es2021":"javascript","es2022":"javascript","es2023":"javascript","ts":"typescript","type script":"typescript","py":"python","python3":"python","python 3":"python","java8":"java","java 8":"java","java11":"java","java 11":"java","java17":"java","java 17":"java","java21":"java","java 21":"java","c sharp":"c#","c-sharp":"c#","csharp":"c#","c #":"c#","cpp":"c++","cplusplus":"c++","c plus plus":"c++","c ++":"c++","ansi c":"c","c language":"c","golang":"go","go lang":"go","rustlang":"rust","rust lang":"rust","php7":"php","php 7":"php","php8":"php","php 8":"php","ruby lang":"ruby","kotlin lang":"kotlin","swift language":"swift","scala lang":"scala","dart lang":"dart","r language":"r","r programming":"r","objective c":"objective-c","objectivec":"objective-c","objc":"objective-c","vb":"visual basic","vb.net":"visual basic","vb net":"visual basic","visual basic .net":"visual basic","pwsh":"powershell","power shell":"powershell","powershell script":"powershell","powershell scripting":"powershell","bash shell":"bash","bash script":"bash","bash scripting":"bash","bourne again shell":"bash","react js":"react","reactjs":"react","react.js":"react","next js":"next.js","nextjs":"next.js","next js framework":"next.js","vue":"vue.js","vue js":"vue.js","vuejs":"vue.js","vue 2":"vue.js","vue2":"vue.js","vue 3":"vue.js","vue3":"vue.js","nuxt":"nuxt.js","nuxt js":"nuxt.js","nuxtjs":"nuxt.js","angular 2":"angular","angular2":"angular","angular 2+":"angular","angular 4":"angular","angular4":"angular","angular 5":"angular","angular5":"angular","angular 6":"angular","angular6":"angular","angular 7":"angular","angular7":"angular","angular 8":"angular","angular8":"angular","angular 9":"angular","angular9":"angular","angular 10":"angular","angular10":"angular","angular 11":"angular","angular11":"angular","angular 12":"angular","angular12":"angular","angular 13":"angular","angular13":"angular","angular 14":"angular","angular14":"angular","angular 15":"angular","angular15":"angular","angular 16":"angular","angular16":"angular","angular 17":"angular","angular17":"angular","angular 18":"angular","angular18":"angular","angular js":"angularjs","angular.js":"angularjs","angular 1":"angularjs","angular 1.x":"angularjs","svelte js":"svelte","sveltejs":"svelte","svelte kit":"sveltekit","svelte-kit":"sveltekit","j query":"jquery","jquery js":"jquery","html5":"html","html 5":"html","css3":"css","css 3":"css","scss":"sass","tailwind":"tailwind css","tailwindcss":"tailwind css","tailwind-css":"tailwind css","bootstrap4":"bootstrap","bootstrap 4":"bootstrap","bootstrap5":"bootstrap","bootstrap 5":"bootstrap","bootstrap css":"bootstrap","mui":"material ui","material-ui":"material ui","materialui":"material ui","chakra-ui":"chakra ui","chakraui":"chakra ui","antd":"ant design","ant-design":"ant design","reduxjs":"redux","redux js":"redux","redux toolkit":"redux","rtk":"redux","zustand js":"zustand","vitejs":"vite","vite js":"vite","webpack js":"webpack","babeljs":"babel","babel js":"babel","three js":"three.js","threejs":"three.js","d3":"d3.js","d3 js":"d3.js","d3js":"d3.js","node js":"node.js","nodejs":"node.js","node":"node.js","express":"express.js","express js":"express.js","expressjs":"express.js","nest js":"nestjs","nest.js":"nestjs","nest js framework":"nestjs","fastify js":"fastify","fastifyjs":"fastify","django framework":"django","flask python":"flask","fast api":"fastapi","fast-api":"fastapi","springboot":"spring boot","spring-boot":"spring boot","spring core":"spring framework","spring-mvc":"spring mvc","laravel php":"laravel","symfony php":"symfony","rails":"ruby on rails","ruby rails":"ruby on rails","ror":"ruby on rails","aspnet core":"asp.net core","asp net core":"asp.net core","aspnetcore":"asp.net core","aspnet":"asp.net","asp net":"asp.net","dotnet":".net","dot net":".net",".net framework":".net","dot net framework":".net","grpc api":"grpc","g rpc":"grpc","graph ql":"graphql","graphql api":"graphql","rest":"rest api","restful":"rest api","restful api":"rest api","restful web services":"rest api","rest web services":"rest api","soap api":"soap","soap web services":"soap","web socket":"websocket","web sockets":"websocket","websockets":"websocket","socket io":"socket.io","socketio":"socket.io","reactnative":"react native","react-native":"react native","flutter sdk":"flutter","android sdk":"android","android development":"android","native android":"android","ios sdk":"ios","ios development":"ios","native ios":"ios","swift ui":"swiftui","android compose":"jetpack compose","compose for android":"jetpack compose","jetpack-compose":"jetpack compose","ionic framework":"ionic","xamarin forms":"xamarin","xamarin.forms":"xamarin","maui":".net maui","dotnet maui":".net maui",".net multi-platform app ui":".net maui","postgres":"postgresql","postgres sql":"postgresql","pgsql":"postgresql","postgre":"postgresql","postgre sql":"postgresql","postgres db":"postgresql","postgresql db":"postgresql","my sql":"mysql","mysql db":"mysql","maria db":"mariadb","sqlite3":"sqlite","sqlite 3":"sqlite","sql server":"microsoft sql server","mssql":"microsoft sql server","ms sql":"microsoft sql server","ms sql server":"microsoft sql server","oracle db":"oracle database","mongo":"mongodb","mongo db":"mongodb","mongodb atlas":"mongodb","redis db":"redis","redis cache":"redis","elastic search":"elasticsearch","elastic-search":"elasticsearch","open search":"opensearch","open-search":"opensearch","cassandra":"apache cassandra","dynamo db":"dynamodb","amazon dynamodb":"dynamodb","aws dynamodb":"dynamodb","firebase firestore":"firestore","cloud firestore":"firestore","google firestore":"firestore","neo 4j":"neo4j","cockroach db":"cockroachdb","snowflake db":"snowflake","bigquery":"google bigquery","big query":"google bigquery","gcp bigquery":"google bigquery","google big query":"google bigquery","redshift":"amazon redshift","aws redshift":"amazon redshift","click house":"clickhouse","supa base":"supabase","prisma orm":"prisma","prisma.js":"prisma","type orm":"typeorm","sequelize js":"sequelize","sequelizejs":"sequelize","sequelize.js":"sequelize","hibernate orm":"hibernate","ef core":"entity framework core","efcore":"entity framework core","ef":"entity framework","sql alchemy":"sqlalchemy","sqlalchemy orm":"sqlalchemy","mongoose js":"mongoose","mongoosejs":"mongoose","drizzle":"drizzle orm","drizzle-orm":"drizzle orm","java persistence api":"jpa","jakarta persistence":"jpa","my batis":"mybatis","dapper orm":"dapper","amazon web services":"aws","amazon aws":"aws","azure":"microsoft azure","ms azure":"microsoft azure","gcp":"google cloud platform","google cloud":"google cloud platform","docker engine":"docker","docker container":"docker","docker containers":"docker","docker-compose":"docker compose","k8s":"kubernetes","k8":"kubernetes","kube":"kubernetes","kubernetes cluster":"kubernetes","helm chart":"helm","helm charts":"helm","hashicorp terraform":"terraform","terraform iac":"terraform","ansible automation":"ansible","jenkins ci":"jenkins","jenkins pipeline":"jenkins","github action":"github actions","gh actions":"github actions","github actions ci":"github actions","github ci":"github actions","gitlab ci":"gitlab ci/cd","gitlab cicd":"gitlab ci/cd","gitlab ci cd":"gitlab ci/cd","gitlab pipeline":"gitlab ci/cd","circle ci":"circleci","travisci":"travis ci","travis":"travis ci","argocd":"argo cd","argo-cd":"argo cd","flux cd":"fluxcd","prometheus monitoring":"prometheus","grafana dashboard":"grafana","data dog":"datadog","newrelic":"new relic","elk":"elastic stack","elk stack":"elastic stack","nginx web server":"nginx","nginx reverse proxy":"nginx","apache2":"apache http server","apache 2":"apache http server","httpd":"apache http server","apache web server":"apache http server","gnu/linux":"linux","linux os":"linux","ubuntu linux":"ubuntu","cent os":"centos","debian linux":"debian","unix os":"unix","git scm":"git","git version control":"git","git hub":"github","git lab":"gitlab","bit bucket":"bitbucket","sonar cube":"sonarqube","sonar-qube":"sonarqube","vault":"hashicorp vault","consul":"hashicorp consul","istio service mesh":"istio","linkerd service mesh":"linkerd","cloud flare":"cloudflare","lambda aws":"aws lambda","amazon lambda":"aws lambda","ec2":"amazon ec2","aws ec2":"amazon ec2","ecs":"amazon ecs","aws ecs":"amazon ecs","eks":"amazon eks","aws eks":"amazon eks","s3":"amazon s3","aws s3":"amazon s3","rds":"amazon rds","aws rds":"amazon rds","cloudfront":"amazon cloudfront","aws cloudfront":"amazon cloudfront","sqs":"amazon sqs","aws sqs":"amazon sqs","sns":"amazon sns","aws sns":"amazon sns","cognito":"amazon cognito","aws cognito":"amazon cognito","azure dev ops":"azure devops","azure function":"azure functions","microsoft azure functions":"azure functions","azure web app":"azure app service","app service azure":"azure app service","aks":"azure kubernetes service","azure aks":"azure kubernetes service","gke":"google kubernetes engine","google gke":"google kubernetes engine","cloud run":"google cloud run","gcp cloud run":"google cloud run","cloud functions":"google cloud functions","gcp cloud functions":"google cloud functions","ai":"artificial intelligence","ml":"machine learning","machine-learning":"machine learning","deep-learning":"deep learning","nlp":"natural language processing","natural-language processing":"natural language processing","computer-vision":"computer vision","image recognition":"computer vision","llm":"large language models","llms":"large language models","large language model":"large language models","genai":"generative ai","gen ai":"generative ai","generative artificial intelligence":"generative ai","rag":"retrieval augmented generation","retrieval-augmented generation":"retrieval augmented generation","embedding":"embeddings","vector embedding":"embeddings","vector embeddings":"embeddings","text embeddings":"embeddings","vector db":"vector database","vector store":"vector database","vector storage":"vector database","pg vector":"pgvector","postgres vector":"pgvector","postgresql vector":"pgvector","lang chain":"langchain","langchain js":"langchain","langchain python":"langchain","llama index":"llamaindex","llama-index":"llamaindex","open ai":"openai","openai api":"openai","huggingface":"hugging face","tensor flow":"tensorflow","tensorflow 2":"tensorflow","tf2":"tensorflow","torch":"pytorch","py torch":"pytorch","keras api":"keras","sklearn":"scikit-learn","scikit learn":"scikit-learn","xg boost":"xgboost","light gbm":"lightgbm","pandas python":"pandas","num py":"numpy","sci py":"scipy","mat plot lib":"matplotlib","open cv":"opencv","opencv-python":"opencv","huggingface transformers":"transformers","transformer library":"transformers","spark":"apache spark","py spark":"pyspark","hadoop":"apache hadoop","kafka":"apache kafka","airflow":"apache airflow","data build tool":"dbt","dbt core":"dbt","data bricks":"databricks","jupyter notebook":"jupyter","jupyter lab":"jupyter","jupyterlab":"jupyter","ml flow":"mlflow","kube flow":"kubeflow","pine cone":"pinecone","weaviate db":"weaviate","milvus db":"milvus","qdrant db":"qdrant","facebook ai similarity search":"faiss","jest js":"jest","jestjs":"jest","vite test":"vitest","vitest js":"vitest","mocha js":"mocha","mochajs":"mocha","chai js":"chai","cypress io":"cypress","cypress.io":"cypress","playwright test":"playwright","selenium webdriver":"selenium","selenium web driver":"selenium","junit4":"junit","junit 4":"junit","junit5":"junit","junit 5":"junit","test ng":"testng","py test":"pytest","unittest":"python unittest","python unit test":"python unittest","r spec":"rspec","php unit":"phpunit","postman api":"postman","hop scotch":"hoppscotch","swagger ui":"swagger","swagger api":"swagger","open api":"openapi","openapi spec":"openapi","open api spec":"openapi","jmeter":"apache jmeter","grafana k6":"k6","locust load testing":"locust","rabbit mq":"rabbitmq","nats.io":"nats","nats io":"nats","activemq":"apache activemq","active mq":"apache activemq","mqtt protocol":"mqtt","web hook":"webhook","webhooks":"webhook","oauth2":"oauth 2.0","oauth 2":"oauth 2.0","oauth2.0":"oauth 2.0","oidc":"openid connect","open id connect":"openid connect","json web token":"jwt","json web tokens":"jwt","key cloak":"keycloak","auth zero":"auth0","saml2":"saml","saml 2.0":"saml","lightweight directory access protocol":"ldap","owasp top 10":"owasp","owasp top ten":"owasp","transport layer security":"tls","secure sockets layer":"ssl","b crypt":"bcrypt","argon 2":"argon2","micro services":"microservices","micro-service architecture":"microservices","microservice architecture":"microservices","microservices architecture":"microservices","monolith":"monolithic architecture","monolithic":"monolithic architecture","event driven architecture":"event-driven architecture","domain driven design":"domain-driven design","ddd":"domain-driven design","clean-architecture":"clean architecture","ports and adapters":"hexagonal architecture","ports & adapters":"hexagonal architecture","command query responsibility segregation":"cqrs","event-sourcing":"event sourcing","software design patterns":"design patterns","design pattern":"design patterns","solid":"solid principles","solid principle":"solid principles","oop":"object-oriented programming","object oriented programming":"object-oriented programming","functional-programming":"functional programming","model view controller":"mvc","model-view-controller":"mvc","model view viewmodel":"mvvm","model-view-viewmodel":"mvvm","cicd":"ci/cd","ci cd":"ci/cd","ci-cd":"ci/cd","continuous integration continuous delivery":"ci/cd","continuous integration and continuous delivery":"ci/cd","continuous integration continuous deployment":"ci/cd","continuous integration and continuous deployment":"ci/cd","agile methodology":"agile","agile software development":"agile","scrum framework":"scrum","kanban board":"kanban","atlassian jira":"jira","atlassian confluence":"confluence","node package manager":"npm","yarn package manager":"yarn","pnpm package manager":"pnpm","apache maven":"maven","mvn":"maven","gradle build":"gradle","python pip":"pip","pip3":"pip","python poetry":"poetry","php composer":"composer","nuget package manager":"nuget","rust cargo":"cargo","gnu make":"make","makefile":"make","c make":"cmake","bazel build":"bazel","vscode":"visual studio code","vs code":"visual studio code","intellij":"intellij idea","py charm":"pycharm","android-studio":"android studio","x code":"xcode","eclipse":"eclipse ide","vi improved":"vim","neo vim":"neovim","nvim":"neovim","javascript object notation":"json","extensible markup language":"xml","yml":"yaml","protobuf":"protocol buffers","proto buf":"protocol buffers","google protobuf":"protocol buffers","avro":"apache avro","parquet":"apache parquet"},"description":"Deterministic CV parser with skill aliases, experience, and education","components":["pdf_text","skill_dictionary","skill_aliases","experience","education"],"persistence":"atomic"}
  $json$::jsonb,
  true
);

INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
VALUES (
  'matching-baseline-v1',
  'MATCHING',
  '1.0.0',
  '{"phase":"internship","components":{"skill":0.60,"experience":0.25,"education":0.15}}'::jsonb,
  true
);

INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
SELECT
  'resume-parser-v2.0',
  'RESUME_PARSER',
  '2.0.0',
  config || '{"phase":"product","responseVersion":"2","components":["pdf_text","section_segmentation","language_detection","skill_dictionary","experience","education","unique_experience"]}'::jsonb,
  true
FROM ai_pipeline_versions
WHERE code = 'resume-parser-v1.2'
ON CONFLICT (code) DO UPDATE SET
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;

INSERT INTO ai_pipeline_versions (code, pipeline_type, semantic_version, config, is_active)
SELECT
  'job-intelligence-v1.0',
  'JOB_PARSER',
  '1.0.0',
  jsonb_build_object(
    'phase', 'product',
    'responseVersion', '1',
    'components', jsonb_build_array('language_detection', 'skill_dictionary', 'experience', 'education', 'text_requirements'),
    'skillAliases', COALESCE(config -> 'skillAliases', '{}'::jsonb)
  ),
  true
FROM ai_pipeline_versions
WHERE code = 'resume-parser-v2.0'
ON CONFLICT (code) DO UPDATE SET
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;

INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-semantic-v1',
  'MATCHING',
  '1.0.0',
  '{"component":"SKILL_SEMANTIC","matchedThreshold":0.8,"partialThreshold":0.65,"formulaVersion":"skill-semantic-cosine-v1","exactSignal":"independent","normalizedScore":"clamped-cosine-percent"}'::jsonb,
  true
)
ON CONFLICT (code) DO UPDATE SET
  pipeline_type = EXCLUDED.pipeline_type,
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;

INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-semantic-v1.1',
  'MATCHING',
  '1.1.0',
  $json$
{"component":"SKILL_SEMANTIC","matchedThreshold":0.7,"partialThreshold":0.6,"formulaVersion":"skill-semantic-cosine-v1","exactSignal":"independent","normalizedScore":"clamped-cosine-percent","thresholdProfile":"bge-m3-multilingual-v1","embeddingProfile":{"provider":"sentence-transformers","model":"BAAI/bge-m3","revision":"e1f456861c4ba62db1cf7fc31093d04e66b5040f","outputDimension":1024,"normalized":true}}
  $json$::jsonb,
  true
);

UPDATE ai_pipeline_versions
SET is_active = false
WHERE code = 'matching-semantic-v1';

INSERT INTO ai_pipeline_versions (
  code,
  pipeline_type,
  semantic_version,
  config,
  is_active
)
VALUES (
  'matching-hybrid-v2',
  'MATCHING',
  '2.0.0',
  $json$
{"formulaVersion":"hybrid-weighted-components-v2","components":{"skill_exact":0.45,"skill_semantic":0.15,"experience":0.25,"education":0.15},"sourcePipelines":{"baseline":"matching-baseline-v1","semantic":"matching-semantic-v1.1"},"unavailablePolicy":"renormalize-scored-components","scoreMeaning":"decision-support-fit-not-hiring-probability"}
  $json$::jsonb,
  true
)
ON CONFLICT (code) DO UPDATE SET
  pipeline_type = EXCLUDED.pipeline_type,
  semantic_version = EXCLUDED.semantic_version,
  config = EXCLUDED.config,
  is_active = EXCLUDED.is_active;
-- Public ids expected by schema.prisma but missing from the baseline
-- tables (spec alignment part 2). Mirrors the baseline convention:
-- varchar(12) DEFAULT public.generate_public_id() NOT NULL + unique index.
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "company_memberships" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "company_memberships" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "company_memberships" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "company_memberships_public_id_uq" ON "company_memberships"("public_id");

ALTER TABLE "job_version_locations" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "job_version_locations" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "job_version_locations" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "job_version_locations" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "job_version_locations_public_id_uq" ON "job_version_locations"("public_id");

ALTER TABLE "job_version_skills" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "job_version_skills" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "job_version_skills" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "job_version_skills" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "job_version_skills_public_id_uq" ON "job_version_skills"("public_id");

ALTER TABLE "application_stage_history" ADD COLUMN IF NOT EXISTS "public_id" VARCHAR(12);
UPDATE "application_stage_history" SET "public_id" = public.generate_public_id() WHERE "public_id" IS NULL;
ALTER TABLE "application_stage_history" ALTER COLUMN "public_id" SET DEFAULT public.generate_public_id();
ALTER TABLE "application_stage_history" ALTER COLUMN "public_id" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "application_stage_history_public_id_uq" ON "application_stage_history"("public_id");

-- Pin the embedding dimension (model outputDimension=1024) so the HNSW
-- index below can build: pgvector requires vector(N) with known dims.
ALTER TABLE "embedding_records" ALTER COLUMN "embedding" TYPE vector(1024) USING "embedding"::vector(1024);

-- Spec Alignment Wave 3 (part 1): async matching idempotency + vectors.

-- ApplicationMatchRun idempotency key for async enqueue dedupe.
ALTER TABLE "application_match_runs" ADD COLUMN IF NOT EXISTS "idempotency_key" VARCHAR(255);
CREATE UNIQUE INDEX IF NOT EXISTS "application_match_runs_idempotency_uq" ON "application_match_runs"("idempotency_key");

-- pgvector ANN index. HNSW preferred; fallback ivfflat (lists=100) when
-- pgvector < 0.5 lacks HNSW. Check: SELECT extversion FROM pg_extension WHERE extname='vector';
CREATE INDEX IF NOT EXISTS "embedding_records_embedding_idx" ON "embedding_records" USING hnsw ("embedding" vector_cosine_ops);

-- Embedding provenance: which pipeline version produced each vector.
ALTER TABLE "embedding_records" ADD COLUMN IF NOT EXISTS "pipeline_version_id" BIGINT;
ALTER TABLE "embedding_records"
  ADD CONSTRAINT "embedding_records_pipeline_version_id_fk"
  FOREIGN KEY ("pipeline_version_id")
  REFERENCES "ai_pipeline_versions"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

-- Candidate opt-out (null = eligible).
ALTER TABLE "candidate_profiles" ADD COLUMN IF NOT EXISTS "recommendations_opt_out" BOOLEAN;
CREATE INDEX IF NOT EXISTS "embedding_records_pipeline_version_idx" ON "embedding_records"("pipeline_version_id");
