using RequisitionService as service from '../../srv/requisition-service';

// Labels (translated in _i18n/i18n*.properties)

annotate service.Requisitions with {
  ID            @UI.Hidden;
  number        @title: '{i18n>Number}';
  title         @title: '{i18n>Title}';
  justification @title: '{i18n>Justification}'  @UI.MultiLineText;
  requester     @title: '{i18n>Requester}';
  department    @title: '{i18n>Department}';
  neededBy      @title: '{i18n>NeededBy}';
  totalAmount   @title: '{i18n>TotalAmount}'    @Measures.ISOCurrency: currency;
  currency      @title: '{i18n>Currency}';
  status        @title: '{i18n>Status}'
                @Common.Text: statusInfo.name  @Common.TextArrangement: #TextOnly
                @Common.ValueListWithFixedValues
                @Common.ValueList: {
                  CollectionPath: 'RequisitionStatuses',
                  Parameters    : [
                    { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' },
                    { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'name' }
                  ]
                };
  approver      @title: '{i18n>Approver}';
  statusCriticality @UI.Hidden;
  canSubmit     @UI.Hidden;
  canDecide     @UI.Hidden;
  isLocked      @UI.Hidden;
  canRetryTransfer @UI.Hidden;
  s4Number      @title: '{i18n>S4Number}';
  s4Status      @title: '{i18n>S4Status}';
  createdAt     @title: '{i18n>CreatedAt}';
};

annotate service.RequisitionStatuses with {
  code @title: '{i18n>Status}'  @Common.Text: name  @Common.TextArrangement: #TextOnly;
};

annotate service.Items with {
  ID          @UI.Hidden;
  requisition @UI.Hidden;
  description @title: '{i18n>Description}';
  quantity    @title: '{i18n>Quantity}';
  unitPrice   @title: '{i18n>UnitPrice}'  @Measures.ISOCurrency: requisition.currency;
  amount      @title: '{i18n>Amount}'     @Measures.ISOCurrency: requisition.currency;
};

annotate service.Attachments with {
  ID          @UI.Hidden;
  requisition @UI.Hidden;
  type        @title: '{i18n>AttachmentType}';
  fileName    @title: '{i18n>FileName}';
  textContent @title: '{i18n>TextContent}'  @UI.MultiLineText;
};

annotate service.AiReviews with {
  ID             @UI.Hidden;
  requisition    @UI.Hidden;
  status         @title: '{i18n>AiStatus}';
  recommendation @title: '{i18n>Recommendation}';
  confidence     @title: '{i18n>Confidence}';
  summary        @title: '{i18n>Summary}';
  risks          @UI.Hidden;
  risksText      @title: '{i18n>Risks}'      @UI.MultiLineText;
  rationale      @title: '{i18n>Rationale}';
  model          @title: '{i18n>Model}';
  promptVersion  @title: '{i18n>PromptVersion}';
  createdAt      @title: '{i18n>ReviewedAt}';
};

annotate service.AuditLog with {
  ID          @UI.Hidden;
  requisition @UI.Hidden;
  action      @title: '{i18n>AuditAction}';
  actor       @title: '{i18n>Actor}';
  timestamp   @title: '{i18n>Timestamp}';
  note        @title: '{i18n>Note}';
};

annotate service.Requisitions actions {
  approve   (comment @title: '{i18n>Comment}');
  reject    (comment @title: '{i18n>Comment}');
  ![return] (comment @title: '{i18n>Comment}');
};

// Requisitions: list report and object page

annotate service.Requisitions with @(
  // Only DRAFT and RETURNED requisitions can be edited or deleted.
  UI.UpdateHidden: { $edmJson: { $Path: 'isLocked' } },
  UI.DeleteHidden: { $edmJson: { $Path: 'isLocked' } },

  UI.HeaderInfo: {
    TypeName      : '{i18n>Requisition}',
    TypeNamePlural: '{i18n>Requisitions}',
    Title         : { Value: title },
    Description   : { Value: number }
  },

  UI.SelectionFields: [ status, department, requester, approver ],

  UI.LineItem: [
    { Value: number },
    { Value: title },
    { Value: department },
    { Value: requester },
    { Value: totalAmount },
    { Value: status, Criticality: statusCriticality },
    { Value: approver },
    { Value: neededBy },
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.submit', Label: '{i18n>Submit}' }
  ],

  UI.PresentationVariant: {
    SortOrder     : [ { Property: createdAt, Descending: true } ],
    Visualizations: [ '@UI.LineItem' ]
  },

  // Object page header
  UI.DataPoint #status: { Value: status, Title: '{i18n>Status}', Criticality: statusCriticality },
  UI.DataPoint #total : { Value: totalAmount, Title: '{i18n>TotalAmount}' },
  UI.DataPoint #approver: { Value: approver, Title: '{i18n>Approver}' },
  UI.HeaderFacets: [
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#status' },
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#total' },
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#approver' }
  ],

  // Workflow actions in the object page header
  UI.Identification: [
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.submit',  Label: '{i18n>Submit}' },
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.approve', Label: '{i18n>Approve}' },
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.return',  Label: '{i18n>Return}' },
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.reject',  Label: '{i18n>Reject}' },
    { $Type: 'UI.DataFieldForAction', Action: 'RequisitionService.retryTransfer', Label: '{i18n>RetryTransfer}' }
  ],

  UI.FieldGroup #general: { Data: [
    { Value: title },
    { Value: department },
    { Value: neededBy },
    { Value: currency },
    { Value: requester },
    { Value: createdAt },
    { Value: s4Number },
    { Value: s4Status }
  ] },
  UI.FieldGroup #justification: { Data: [ { Value: justification } ] },

  UI.Facets: [
    { $Type: 'UI.CollectionFacet', ID: 'details', Label: '{i18n>General}', Facets: [
      { $Type: 'UI.ReferenceFacet', Label: '{i18n>General}',       Target: '@UI.FieldGroup#general' },
      { $Type: 'UI.ReferenceFacet', Label: '{i18n>Justification}', Target: '@UI.FieldGroup#justification' }
    ] },
    { $Type: 'UI.ReferenceFacet', ID: 'items',       Label: '{i18n>Items}',       Target: 'items/@UI.LineItem' },
    { $Type: 'UI.ReferenceFacet', ID: 'attachments', Label: '{i18n>Attachments}', Target: 'attachments/@UI.LineItem' },
    { $Type: 'UI.ReferenceFacet', ID: 'aiReviews',   Label: '{i18n>AiReview}',    Target: 'aiReviews/@UI.PresentationVariant' },
    { $Type: 'UI.ReferenceFacet', ID: 'history',     Label: '{i18n>History}',     Target: 'auditLog/@UI.PresentationVariant' }
  ],

  // Item changes refresh the total while editing
  Common.SideEffects #items: {
    SourceEntities  : [ items ],
    TargetProperties: [ 'totalAmount' ]
  }
);

// Which workflow action applies depends on the status, and actions run on
// saved data only (not while a draft is open). After an action
// the status, the AI review and the history are refreshed.
annotate service.Requisitions actions {
  submit @(
    Core.OperationAvailable: { $edmJson: { $And: [ { $Path: 'in/canSubmit' }, { $Path: 'in/IsActiveEntity' } ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/approver', 'in/statusCriticality', 'in/canSubmit', 'in/canDecide', 'in/isLocked' ],
      TargetEntities  : [ 'in/aiReviews', 'in/auditLog' ]
    }
  );
  approve @(
    Core.OperationAvailable: { $edmJson: { $And: [ { $Path: 'in/canDecide' }, { $Path: 'in/IsActiveEntity' } ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/s4Number', 'in/s4Status', 'in/canRetryTransfer', 'in/status', 'in/statusCriticality', 'in/canSubmit', 'in/canDecide', 'in/isLocked' ],
      TargetEntities  : [ 'in/auditLog' ]
    }
  );
  reject @(
    Core.OperationAvailable: { $edmJson: { $And: [ { $Path: 'in/canDecide' }, { $Path: 'in/IsActiveEntity' } ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusCriticality', 'in/canSubmit', 'in/canDecide', 'in/isLocked' ],
      TargetEntities  : [ 'in/auditLog' ]
    }
  );
  retryTransfer @(
    Core.OperationAvailable: { $edmJson: { $And: [ { $Path: 'in/canRetryTransfer' }, { $Path: 'in/IsActiveEntity' } ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/s4Number', 'in/s4Status', 'in/canRetryTransfer' ],
      TargetEntities  : [ 'in/auditLog' ]
    }
  );
  ![return] @(
    Core.OperationAvailable: { $edmJson: { $And: [ { $Path: 'in/canDecide' }, { $Path: 'in/IsActiveEntity' } ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusCriticality', 'in/canSubmit', 'in/canDecide', 'in/isLocked' ],
      TargetEntities  : [ 'in/auditLog' ]
    }
  );
};

// Sub-tables

annotate service.Items with @(
  UI.LineItem: [
    { Value: description },
    { Value: quantity },
    { Value: unitPrice },
    { Value: amount }
  ],
  Common.SideEffects #amount: {
    SourceProperties: [ quantity, unitPrice ],
    TargetProperties: [ 'amount' ]
  }
);

annotate service.Attachments with @(
  UI.LineItem: [
    { Value: type },
    { Value: fileName },
    { Value: textContent }
  ]
);

annotate service.AiReviews with @(
  UI.LineItem: [
    { Value: createdAt },
    { Value: recommendation, Criticality: { $edmJson: { $If: [ { $Eq: [ { $Path: 'recommendation' }, 'APPROVE' ] }, 3, 2 ] } } },
    { Value: confidence },
    { Value: summary },
    { Value: risksText },
    { Value: rationale },
    { Value: status },
    { Value: model }
  ],
  UI.PresentationVariant: {
    SortOrder     : [ { Property: createdAt, Descending: true } ],
    Visualizations: [ '@UI.LineItem' ]
  }
);

annotate service.AuditLog with @(
  UI.LineItem: [
    { Value: timestamp },
    { Value: action },
    { Value: actor },
    { Value: note }
  ],
  UI.PresentationVariant: {
    SortOrder     : [ { Property: timestamp, Descending: true } ],
    Visualizations: [ '@UI.LineItem' ]
  }
);
