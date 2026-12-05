import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from 'n8n-workflow';

export class OperateCenterApi implements ICredentialType {
  name = 'operateCenterApi';

  displayName = 'Operate.Center API';

  documentationUrl = 'https://operate.center/docs';

  properties: INodeProperties[] = [
    {
      displayName: 'API Key (agt_... or op_...)',
      name: 'apiKey',
      type: 'string',
      typeOptions: {
        password: true,
      },
      default: '',
      placeholder: 'agt_...',
      description:
        'Generate at https://operate.center/creator → API Keys. Note: Stripe Connect (https://operate.center/dashboard/earnings) is separate and includes a 90-day escrow grace window.',
    },
    {
      displayName: 'API Base URL',
      name: 'apiUrl',
      type: 'string',
      default: 'https://operate.center',
      description: 'Base HTTPS URL of the Operate.Center marketplace API.',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.apiKey}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.apiUrl}}',
      url: '/api/agent/hub',
      method: 'GET',
    },
  };
}
